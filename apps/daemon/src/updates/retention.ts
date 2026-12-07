import { lstat, readdir, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { InstallationStore, inspectTree, inside, owned, readMetadata, writeMetadata } from './installationStore.js';

export type InstallationReferences = {
  /** A caller must have verified readiness before allowing automatic retention. */
  healthy: boolean;
  active: string;
  rollback?: string;
  references: Array<{ path: string; reason: string }>;
};
export type RetentionReport = {
  at: string; dryRun: boolean; deleted: string[]; eligible: string[];
  retained: Array<{ name: string; reasons: string[] }>;
  reclaimedBytes: number; errors: string[];
};
type Deletion = { name: string; trash: string; device: number; inode: number; allocatedBytes: number };
type Journal = { schema: 1; entries: Deletion[] };
const TRASH = /^\.trash-[a-f0-9-]{36}$/;
const STAGE = /^\.prepare-[A-Za-z0-9-]+$/;

function reasons(path: string, refs: InstallationReferences): string[] {
  return [
    { path: refs.active, reason: 'active installation' },
    ...(refs.rollback ? [{ path: refs.rollback, reason: 'verified rollback' }] : []),
    ...refs.references,
  ].filter(ref => inside(path, ref.path) || inside(ref.path, path)).map(ref => ref.reason);
}

async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

/** A slot that lost its entry point is no more use to fall back to than a missing one. */
export async function runnable(store: InstallationStore, slot: string): Promise<boolean> {
  try { await owned(join(slot, store.packageRelative(), 'dist/index.js'), false); return true; }
  catch { return false; }
}

/** Only known package slots or explicitly owned preparation directories are removed.
 * The journal survives interruption between rename and removal, including partial removal.
 * All callers (installer, activator, inventory and cleanup) share the store lease.
 */
export async function retainInstallations(store: InstallationStore,
  readReferences: () => Promise<InstallationReferences>, options: {
    dryRun?: boolean; remove?: (path: string) => Promise<void>; errors?: string[];
  } = {}): Promise<RetentionReport> {
  await store.assertLocked();
  const report: RetentionReport = { at: new Date().toISOString(), dryRun: options.dryRun ?? false,
    deleted: [], eligible: [], retained: [], reclaimedBytes: 0, errors: [...options.errors ?? []] };
  const journalPath = join(store.metadata, 'deletions.json');
  let journal: Journal = { schema: 1, entries: [] };
  const save = () => writeMetadata(journalPath, journal);
  const snapshot = async () => {
    await store.assertLocked();
    const refs = await readReferences();
    if (!refs.healthy || !refs.active || !inside(store.root, refs.active) || refs.active === store.root)
      throw new Error('Cleanup requires a verified healthy active installation in this store');
    await owned(refs.active, true);
    return refs;
  };
  const retained = (name: string, why: string[]) => report.retained.push({ name, reasons: [...new Set(why)] });
  try {
    if (!process.getuid) throw new Error('Automatic installation cleanup requires a verified owner ACL implementation on this platform');
    const { rollback } = await snapshot();
    if (rollback && !await runnable(store, rollback))
      report.errors.push(`Recorded rollback ${basename(rollback)} is missing from disk`);
    if (await exists(journalPath)) journal = await readMetadata<Journal>(journalPath);
    if (journal.schema !== 1 || !Array.isArray(journal.entries) || journal.entries.length > 1000)
      throw new Error('Invalid deletion journal');
    for (const entry of journal.entries) {
      if (!TRASH.test(entry.trash) || !Number.isSafeInteger(entry.device) || !Number.isSafeInteger(entry.inode) ||
          !Number.isFinite(entry.allocatedBytes) || entry.allocatedBytes < 0) throw new Error('Unsafe deletion journal');
      if (!STAGE.test(entry.name)) store.slot(entry.name);
    }
    const remove = options.remove ?? (path => rm(path, { recursive: true, force: false }));
    async function finish(entry: Deletion): Promise<void> {
      const source = join(store.root, entry.name), trash = join(store.root, entry.trash);
      if (!await exists(trash)) {
        // Intent persisted before rename, or removal finished before the journal update.
        if (!await exists(source)) report.deleted.push(entry.name);
        if (!report.dryRun) { journal.entries = journal.entries.filter(item => item !== entry); await save(); }
        return;
      }
      const info = await owned(trash, true);
      if (info.dev !== entry.device || info.ino !== entry.inode) throw new Error('Quarantined installation identity changed');
      const refs = await snapshot();
      const protectedBy = [...reasons(source, refs), ...reasons(trash, refs)];
      if (protectedBy.length) {
        if (!report.dryRun && !await exists(source)) {
          await rename(trash, source);
          journal.entries = journal.entries.filter(item => item !== entry); await save();
        }
        retained(entry.name, protectedBy); return;
      }
      // A partially removed tree need no longer contain its package, but ownership,
      // internal links, original inode and the durable intent must still validate.
      const remaining = await inspectTree(trash, source);
      const latest = await snapshot();
      const changed = [...reasons(source, latest), ...reasons(trash, latest)];
      if (changed.length) {
        if (!report.dryRun && !await exists(source)) {
          await rename(trash, source);
          journal.entries = journal.entries.filter(item => item !== entry); await save();
        }
        retained(entry.name, changed); return;
      }
      const finalIdentity = await owned(trash, true);
      if (finalIdentity.dev !== entry.device || finalIdentity.ino !== entry.inode) throw new Error('Deletion target changed');
      report.eligible.push(entry.name);
      if (report.dryRun) return;
      await remove(trash);
      report.deleted.push(entry.name); report.reclaimedBytes += remaining.allocatedBytes;
      journal.entries = journal.entries.filter(item => item !== entry); await save();
    }
    for (const entry of [...journal.entries]) {
      try { await finish(entry); } catch (error) { report.errors.push(`${entry.name}: ${(error as Error).message}`); }
    }
    const pending = new Set(journal.entries.flatMap(item => [item.name, item.trash]));
    for (const name of await readdir(store.root)) {
      if (name === '.maintenance' || pending.has(name)) continue;
      try {
        const path = join(store.root, name), refs = await snapshot();
        const protectedBy = reasons(path, refs);
        if (protectedBy.length) { retained(name, protectedBy); continue; }
        let candidate: { device: number; inode: number; allocatedBytes: number };
        if (STAGE.test(name)) {
          const marker = await readMetadata<{ schema: number; kind: string }>(join(path, '.lucidity-stage.json'));
          if (marker.schema !== 1 || marker.kind !== store.kind) throw new Error('Unowned staging directory');
          const info = await owned(path, true);
          candidate = { device: info.dev, inode: info.ino, ...await inspectTree(path) };
        } else candidate = await store.inspect(name);
        // References can change while scanning a large dependency tree.
        const changed = reasons(path, await snapshot());
        if (changed.length) { retained(name, changed); continue; }
        if (report.dryRun) { report.eligible.push(name); continue; }
        const entry: Deletion = { name, trash: `.trash-${randomUUID()}`, device: candidate.device,
          inode: candidate.inode, allocatedBytes: candidate.allocatedBytes };
        journal.entries.push(entry); await save();
        const identity = await owned(path, true);
        if (identity.dev !== entry.device || identity.ino !== entry.inode) throw new Error('Installation changed before quarantine');
        const lastCheck = reasons(path, await snapshot());
        if (lastCheck.length) {
          journal.entries = journal.entries.filter(item => item !== entry); await save();
          retained(name, lastCheck); continue;
        }
        await rename(path, join(store.root, entry.trash));
        await finish(entry);
      } catch (error) {
        retained(name, ['inspection or cleanup failed']); report.errors.push(`${name}: ${(error as Error).message}`);
      }
    }
  } catch (error) { report.errors.push((error as Error).message); }
  // Never turn successful activation into a rollback because retention failed.
  if (!report.dryRun) {
    try { await writeMetadata(join(store.metadata, 'cleanup-report.json'), report); }
    catch (error) { report.errors.push(`Could not save cleanup report: ${(error as Error).message}`); }
  }
  return report;
}
