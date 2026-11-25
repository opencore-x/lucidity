// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { assertPrivateControlPath, preparePrivateControlDirectory } from './privateControlPath.js';

const intentSchema = z.object({
  id: z.string().uuid(), installation: z.string().min(1).max(4096),
  // Hash of the immutable, operator-provisioned request; never executable input.
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type ReplacementIntent = z.infer<typeof intentSchema>;
const phaseSchema = z.enum(['draining', 'detaching', 'replacing', 'starting', 'verifying', 'resuming', 'complete',
  'rollback_detaching', 'restoring', 'rollback_starting', 'rollback_verifying', 'rollback_resuming', 'rolled_back']);
const stateSchema = z.object({ schema: z.literal(1), intent: intentSchema, phase: phaseSchema }).strict();
// Older helpers strictly accept schema 1. Keep a schema-2 slot marker after
// archival so they cannot mistake a released slot for a never-used database.
const archivedSlotSchema = z.object({ schema: z.literal(2), archived: intentSchema }).strict();
export type ReplacementState = z.infer<typeof stateSchema>;

/** All effects must be idempotent and bound to the immutable request. A returned
 * promise is a verified postcondition, not merely an accepted OS command.
 * detach must reprove drain OR already-absent service and daemon ownership before
 * stopping/unregistering anything. start must reject a foreign registered job.
 * verify must authenticate the replacement supervisor and reprove its parked
 * handover. resume must verify the matching cancellation; unknown replies fail.
 * The helper never treats an earlier persisted phase as a fresh drain receipt. */
export type ReplacementDriver = {
  drain(id: string): Promise<void>;
  detach(id: string): Promise<void>;
  replace(): Promise<void>;
  start(): Promise<void>;
  verify(id: string): Promise<void>;
  resume(id: string): Promise<void>;
};

/** Restore is conditional on the exact saved old/new definitions. It must not
 * reset the daemon journal, identity, work receipts or catalog replay protection. */
export type RollbackDriver = {
  detach(id: string): Promise<void>;
  restore(): Promise<void>;
  startPrevious(): Promise<void>;
  verifyPrevious(id: string): Promise<void>;
  resumePrevious(id: string): Promise<void>;
};

async function privateDatabaseFile(path: string) {
  let file;
  try { file = await open(path, 'wx', 0o600); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  try { await assertPrivateControlPath(path, false); }
  finally { await file?.close(); }
  for (const suffix of ['-journal', '-wal', '-shm']) {
    try { await assertPrivateControlPath(path + suffix, false); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

/** A helper owns a separate OS-released lock across durable state commits. It
 * must run outside the supervisor being replaced. One immutable intent owns the
 * installation until explicit recovery/archival; no request overwrites it.
 * Parent trust has the same installer-provisioning contract as discovery. */
export async function openReplacementHelper(directory: string, raw: ReplacementIntent) {
  const intent = intentSchema.parse(raw);
  await preparePrivateControlDirectory(directory);
  const lockPath = join(directory, 'replacement-owner.sqlite');
  await privateDatabaseFile(lockPath);
  const lock = new DatabaseSync(lockPath);
  let db: InstanceType<typeof DatabaseSync> | undefined;
  try {
    lock.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE;');
    const path = join(directory, 'replacement.sqlite');
    await privateDatabaseFile(path);
    db = new DatabaseSync(path);
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS replacement (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS replacement_archive (id TEXT PRIMARY KEY, value TEXT NOT NULL);');
    const database = db;
    const row = database.prepare('SELECT value FROM replacement WHERE id=1').get() as { value: string } | undefined;
    const slot = row ? JSON.parse(row.value) : undefined;
    const archivedSlot = slot?.schema === 2 ? archivedSlotSchema.parse(slot) : undefined;
    const active = slot && !archivedSlot ? stateSchema.parse(slot) : undefined;
    if (archivedSlot) {
      const saved = database.prepare('SELECT value FROM replacement_archive WHERE id=?').get(archivedSlot.archived.id) as { value: string } | undefined;
      const prior = saved && stateSchema.parse(JSON.parse(saved.value));
      if (!prior || !['complete', 'rolled_back'].includes(prior.phase)
        || JSON.stringify(prior.intent) !== JSON.stringify(archivedSlot.archived)) throw Error('Invalid archived slot receipt');
      if (archivedSlot.archived.installation !== intent.installation) throw Error('Replacement installation identity changed');
    }
    const receipt = database.prepare('SELECT value FROM replacement_archive WHERE id=?').get(intent.id) as { value: string } | undefined;
    let archived = Boolean(receipt);
    let state: ReplacementState = receipt ? stateSchema.parse(JSON.parse(receipt.value))
      : active ?? { schema: 1, intent, phase: 'draining' };
    if (JSON.stringify(state.intent) !== JSON.stringify(intent)) throw Error('Another immutable replacement intent owns this installation');
    if (archived && (!['complete', 'rolled_back'].includes(state.phase)
      || active?.intent.id === intent.id))
      throw Error('Invalid archived replacement state');
    // An archived UUID can return its receipt but can never execute again. Keep
    // every receipt: deleting old UUIDs would allow stale requests to replay.
    if (!active && !archived) {
      const prior = database.prepare('SELECT value FROM replacement_archive LIMIT 1').get() as { value: string } | undefined;
      if (prior && stateSchema.parse(JSON.parse(prior.value)).intent.installation !== intent.installation)
        throw Error('Replacement installation identity changed');
    }
    const write = (next: ReplacementState) => {
      const validated = stateSchema.parse(next);
      database.prepare('INSERT INTO replacement(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(JSON.stringify(validated));
      state = validated;
    };
    if (!active && !archived) write(state);
    let running: Promise<void> | undefined, closing: Promise<void> | undefined, closed = false;
    const execute = (steps: Record<string, { effect(): Promise<void>; next: ReplacementState['phase'] }>, terminal: ReplacementState['phase']) => {
      running = Promise.resolve().then(async () => {
        while (state.phase !== terminal) {
          const step = steps[state.phase];
          if (!step) throw Error('Replacement direction does not match durable state');
          await step.effect();
          write({ ...state, phase: step.next });
        }
      }).finally(() => { running = undefined; });
      return running;
    };
    return {
      read(): ReplacementState { if (closed) throw Error('Replacement helper is closed'); return structuredClone(state); },
      /** Explicit terminal acknowledgement. Preserve the receipt and release the
       * active slot in one SQLite transaction, without touching daemon state or
       * control credentials. A lost reply can reopen this exact intent to read
       * or acknowledge its receipt again; execution remains forbidden. */
      archive(): ReplacementState {
        if (closing || closed) throw Error('Replacement helper is closing');
        if (running) throw Error('Wait for the active replacement operation before archival');
        if (!['complete', 'rolled_back'].includes(state.phase)) throw Error('Only a completed replacement can be archived');
        if (!archived) {
          database.exec('BEGIN IMMEDIATE');
          try {
            database.prepare('INSERT INTO replacement_archive(id,value) VALUES(?,?)').run(intent.id, JSON.stringify(state));
            database.prepare('UPDATE replacement SET value=? WHERE id=1').run(JSON.stringify({ schema: 2, archived: intent }));
            database.exec('COMMIT');
          } catch (error) { database.exec('ROLLBACK'); throw error; }
          archived = true;
        }
        return structuredClone(state);
      },
      run(driver: ReplacementDriver): Promise<void> {
        if (closing || closed) return Promise.reject(Error('Replacement helper is closing'));
        if (archived) return Promise.reject(Error('Replacement intent is archived; execution is forbidden'));
        if (['rollback_detaching', 'restoring', 'rollback_starting', 'rollback_verifying', 'rollback_resuming', 'rolled_back'].includes(state.phase))
          return Promise.reject(Error('Replacement is rolling back; forward execution is forbidden'));
        if (running) return running;
        return execute({
          draining: { effect: () => driver.drain(intent.id), next: 'detaching' },
          detaching: { effect: () => driver.detach(intent.id), next: 'replacing' },
          replacing: { effect: () => driver.replace(), next: 'starting' },
          starting: { effect: () => driver.start(), next: 'verifying' },
          verifying: { effect: () => driver.verify(intent.id), next: 'resuming' },
          resuming: { effect: () => driver.resume(intent.id), next: 'complete' },
        }, 'complete');
      },
      rollback(driver: RollbackDriver): Promise<void> {
        if (closing || closed) return Promise.reject(Error('Replacement helper is closing'));
        if (archived) return Promise.reject(Error('Replacement intent is archived; execution is forbidden'));
        if (running) return Promise.reject(Error('Wait for the active replacement operation before rollback'));
        // Even a lost resume reply may mean work is running. A later rollback
        // needs a new drain transaction, not restoration under this old receipt.
        if (['resuming', 'complete'].includes(state.phase))
          return Promise.reject(Error('Admission may have resumed; rollback requires a new handover'));
        if (['draining', 'detaching', 'replacing', 'starting', 'verifying'].includes(state.phase))
          write({ ...state, phase: 'rollback_detaching' });
        return execute({
          rollback_detaching: { effect: () => driver.detach(intent.id), next: 'restoring' },
          restoring: { effect: () => driver.restore(), next: 'rollback_starting' },
          rollback_starting: { effect: () => driver.startPrevious(), next: 'rollback_verifying' },
          rollback_verifying: { effect: () => driver.verifyPrevious(intent.id), next: 'rollback_resuming' },
          rollback_resuming: { effect: () => driver.resumePrevious(intent.id), next: 'rolled_back' },
        }, 'rolled_back');
      },
      close(): Promise<void> {
        if (!closing) closing = Promise.resolve().then(async () => {
          try { await running?.catch(() => {}); }
          finally { closed = true; try { database.close(); } finally { lock.close(); } }
        });
        return closing;
      },
    };
  } catch (error) { try { db?.close(); } finally { lock.close(); } throw error; }
}
