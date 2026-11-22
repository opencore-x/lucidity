import { lstat, mkdir, open, readFile, readdir, readlink, realpath, rename, rm } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { createReadStream } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep, toNamespacedPath } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DaemonLease } from '../daemonLease.js';

export type InstallationKind = 'development' | 'managed';
export type InstallationReceipt = {
  schema: 1; kind: InstallationKind; artifact: string; packagePath: string; preparedAt: string;
};
export type Installation = {
  name: string; path: string; packagePath: string; version: string;
  bytes: number; allocatedBytes: number; device: number; inode: number;
  receipt?: InstallationReceipt;
};
const PACKAGE = '@opencorelabs/lucidity';
const RECEIPT = '.lucidity-installation.json';
const SLOT = /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/;

export function inside(parent: string, path: string): boolean {
  const part = relative(toNamespacedPath(parent), toNamespacedPath(path));
  return part === '' || (!isAbsolute(part) && part !== '..' && !part.startsWith(`..${sep}`));
}

/** Never follow an ownership boundary supplied by an installation or marker. */
export async function owned(path: string, directory?: boolean): Promise<Stats> {
  const info = await lstat(path);
  if (info.isSymbolicLink() || (directory === true && !info.isDirectory()) ||
      (directory === false && !info.isFile()) ||
      (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o022) !== 0)))
    throw new Error(`Unsafe installation ownership or path: ${path}`);
  return info;
}

export async function readMetadata<T>(path: string): Promise<T> {
  if ((await owned(path, false)).size > 128 * 1024) throw new Error('Installation metadata is too large');
  return JSON.parse(await readFile(path, 'utf8'));
}

export async function writeMetadata(path: string, value: unknown): Promise<void> {
  await owned(dirname(path), true);
  try { await owned(path, false); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(`${JSON.stringify(value, null, 2)}\n`); await file.sync(); }
    finally { await file.close(); }
    await rename(temporary, path);
    if (process.platform !== 'win32') {
      const directory = await open(dirname(path), 'r');
      try { await directory.sync(); } finally { await directory.close(); }
    }
  } finally { await rm(temporary, { force: true }); }
}

/** npm's internal bin/vendor links are allowed, but no link may escape the slot. */
export async function inspectTree(root: string, quarantineOriginal?: string): Promise<{ bytes: number; allocatedBytes: number }> {
  let bytes = 0, allocatedBytes = 0;
  const inodes = new Set<string>();
  async function visit(path: string): Promise<void> {
    const info = await lstat(path);
    if (process.getuid && (info.uid !== process.getuid() || (!info.isSymbolicLink() && (info.mode & 0o022) !== 0)))
      throw new Error(`Unsafe installation ownership: ${path}`);
    if (info.isSymbolicLink()) {
      let target = resolve(dirname(path), await readlink(path));
      if (quarantineOriginal && inside(quarantineOriginal, target))
        target = join(root, relative(toNamespacedPath(quarantineOriginal), toNamespacedPath(target)));
      if (!inside(root, target)) throw new Error(`Installation link escapes slot: ${path}`);
      try {
        if (!inside(root, await realpath(target))) throw new Error(`Installation link escapes slot: ${path}`);
      } catch (error) {
        // Interrupted removal can leave internal links whose targets were removed.
        if (!quarantineOriginal || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    } else if (info.isDirectory()) {
      for (const name of await readdir(path)) await visit(join(path, name));
    } else if (!info.isFile()) throw new Error(`Unsupported installation file: ${path}`);
    const key = `${info.dev}:${info.ino}`;
    if (!inodes.has(key)) { bytes += info.size; allocatedBytes += info.blocks * 512; inodes.add(key); }
  }
  await owned(root, true);
  await visit(root);
  return { bytes, allocatedBytes };
}

/** A single OS-released lease covers preparation, activation and retention. */
export class InstallationStore {
  private lease?: DaemonLease;
  private identity?: Stats;
  private metadataIdentity?: Stats;
  readonly metadata: string;
  constructor(readonly root: string, readonly kind: InstallationKind) {
    if (!isAbsolute(root) || resolve(root) !== root || root.includes('\0') ||
        basename(root) !== (kind === 'managed' ? 'runtimes' : 'installations'))
      throw new Error('Expected a dedicated absolute installation store');
    this.metadata = join(root, '.maintenance');
  }

  async lock(): Promise<void> {
    if (this.lease) throw new Error('Installation store is already locked');
    // A canonical existing parent prevents accidentally adopting a symlinked store.
    if (await realpath(dirname(this.root)) !== dirname(this.root)) throw new Error('Installation parent must be canonical');
    await mkdir(this.root, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
    this.identity = await owned(this.root, true);
    if (await realpath(this.root) !== this.root) throw new Error('Installation store must not be a link');
    await mkdir(this.metadata, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
    this.metadataIdentity = await owned(this.metadata, true);
    for (const name of ['daemon-owner.sqlite', 'daemon-owner.sqlite-journal', 'daemon-owner.sqlite-wal', 'daemon-owner.sqlite-shm']) {
      try { await owned(join(this.metadata, name), false); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    this.lease = new DaemonLease(this.metadata);
  }

  close(): void { this.lease?.close(); this.lease = undefined; }

  async assertLocked(): Promise<void> {
    if (!this.lease || !this.identity) throw new Error('Installation operation requires the store lease');
    const current = await owned(this.root, true);
    if (current.dev !== this.identity.dev || current.ino !== this.identity.ino || await realpath(this.root) !== this.root)
      throw new Error('Installation store changed during operation');
    const metadata = await owned(this.metadata, true);
    if (metadata.dev !== this.metadataIdentity?.dev || metadata.ino !== this.metadataIdentity?.ino)
      throw new Error('Installation lock directory changed during operation');
  }

  slot(name: string): string {
    if (!SLOT.test(name)) throw new Error('Invalid installation slot name');
    return join(this.root, name);
  }

  packageRelative(): string { return this.kind === 'managed' ? 'runtime' : 'node_modules/@opencorelabs/lucidity'; }

  async inspect(name: string): Promise<Installation> {
    await this.assertLocked();
    const path = this.slot(name), identity = await owned(path, true);
    const names = await readdir(path);
    const allowed = this.kind === 'managed' ? ['runtime', RECEIPT] : ['node_modules', 'package.json', 'package-lock.json', RECEIPT,
      'installation.json', 'lucidity.tgz', 'SOURCE_REVISION'];
    if (names.some(item => !allowed.includes(item))) throw new Error(`Unrecognized files in installation: ${name}`);
    const size = await inspectTree(path);
    // Earlier local refreshes retained their source marker and original tarball.
    // Adopt these exact formats only after binding them to this slot and archive.
    if (names.includes('SOURCE_REVISION')) {
      await owned(join(path, 'SOURCE_REVISION'), false);
      const revision = (await readFile(join(path, 'SOURCE_REVISION'), 'utf8')).trim();
      if (!/^[a-f0-9]{40}$/.test(revision) || !name.endsWith(`-${revision.slice(0, 8)}`)) throw new Error('Invalid legacy source marker');
    }
    if (names.includes('installation.json') || names.includes('lucidity.tgz')) {
      const legacy = await readMetadata<Record<string, unknown>>(join(path, 'installation.json'));
      const revision = legacy.commit ?? legacy.sourceCommit ?? legacy.source, digest = legacy.archiveSha256 ?? legacy.sha256;
      if (typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision) || !name.endsWith(`-${revision.slice(0, 8)}`) ||
          typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid legacy installation provenance');
      const archive = join(path, 'lucidity.tgz'); await owned(archive, false);
      const hash = createHash('sha256'); for await (const chunk of createReadStream(archive)) hash.update(chunk);
      if (hash.digest('hex') !== digest) throw new Error('Legacy archive differs from recorded artifact');
    }
    const packagePath = join(path, this.packageRelative());
    await owned(packagePath, true);
    const manifest = await readMetadata<{ name: string; version: string }>(join(packagePath, 'package.json'));
    if (manifest.name !== PACKAGE || !SLOT.test(manifest.version) ||
        !(name === manifest.version || name.startsWith(`${manifest.version}-`) || name.startsWith(`${manifest.version}+`)))
      throw new Error(`Installation package identity mismatch: ${name}`);
    await owned(join(packagePath, 'dist/index.js'), false);
    await owned(join(packagePath, 'bin/lucidity.js'), false);
    let receipt: InstallationReceipt | undefined;
    try {
      receipt = await readMetadata<InstallationReceipt>(join(path, RECEIPT));
      if (receipt.schema !== 1 || receipt.kind !== this.kind || receipt.packagePath !== this.packageRelative() ||
          typeof receipt.artifact !== 'string' || !/^(sha256-[a-f0-9]{64}|sha512-[A-Za-z0-9+/]{86}==)$/.test(receipt.artifact) ||
          !Number.isFinite(Date.parse(receipt.preparedAt))) throw new Error('Invalid installation receipt');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return { name, path, packagePath, version: manifest.version, device: identity.dev, inode: identity.ino,
      ...size, ...(receipt ? { receipt } : {}) };
  }

  async recordPrepared(name: string, artifact: string): Promise<void> {
    await this.assertLocked();
    const path = this.slot(name);
    await owned(path, true);
    await writeMetadata(join(path, RECEIPT), { schema: 1, kind: this.kind, artifact,
      packagePath: this.packageRelative(), preparedAt: new Date().toISOString() } satisfies InstallationReceipt);
  }
}

export async function withInstallationStore<T>(root: string, kind: InstallationKind,
  action: (store: InstallationStore) => Promise<T>, existing?: InstallationStore): Promise<T> {
  if (existing) {
    if (existing.root !== root || existing.kind !== kind) throw new Error('Installation lease belongs to another store');
    await existing.assertLocked();
    return action(existing);
  }
  const store = new InstallationStore(root, kind);
  await store.lock();
  try { return await action(store); } finally { store.close(); }
}
