import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, realpath, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { InstallationStore, withInstallationStore, writeMetadata } from './installationStore.js';

const exec = promisify(execFile);
const artifact = `sha256-${'a'.repeat(64)}`;
async function fixture(run: (directory: string, store: InstallationStore) => Promise<void>) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-install-store-')));
  try { await withInstallationStore(join(directory, 'installations'), 'development', store => run(directory, store)); }
  finally { await rm(directory, { recursive: true, force: true }); }
}
async function slot(store: InstallationStore, name = '0.9.6-dev-abc') {
  const path = join(store.slot(name), store.packageRelative());
  await mkdir(join(path, 'dist'), { recursive: true });
  await mkdir(join(path, 'bin'));
  await writeFile(join(path, 'package.json'), JSON.stringify({ name: '@opencorelabs/lucidity', version: '0.9.6' }));
  await writeFile(join(path, 'dist/index.js'), 'fixture');
  await writeFile(join(path, 'bin/lucidity.js'), 'fixture');
  return path;
}

test('owned legacy prefixes and recorded artifacts have one validated identity', () => fixture(async (_, store) => {
  const path = await slot(store);
  const legacy = await store.inspect('0.9.6-dev-abc');
  assert.equal(legacy.packagePath, path); assert.equal(legacy.receipt, undefined);
  await store.recordPrepared(legacy.name, artifact);
  const recorded = await store.inspect(legacy.name);
  assert.equal(recorded.receipt?.artifact, artifact);
  assert.ok(recorded.bytes > 0); assert.ok(recorded.allocatedBytes > 0);
  assert.equal(recorded.inode, legacy.inode);
}));

test('a second process cannot prepare or clean a leased store', () => fixture(async (_, store) => {
  const module = new URL('./installationStore.ts', import.meta.url).href;
  await assert.rejects(exec(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
    `import {withInstallationStore} from ${JSON.stringify(module)}; await withInstallationStore(${JSON.stringify(store.root)}, 'development', async()=>{});`]), /already running/);
  store.close();
  await withInstallationStore(store.root, 'development', async next => { await next.assertLocked(); });
}));

test('only dedicated canonical roots and safe slot names are accepted', () => fixture(async (directory, store) => {
  assert.throws(() => new InstallationStore(directory, 'development'), /dedicated/);
  assert.throws(() => store.slot('../config'), /Invalid/);
  assert.throws(() => store.slot('0.9.6/child'), /Invalid/);
  const holder = join(directory, 'alias'); await mkdir(holder);
  await symlink(store.root, join(holder, 'installations'), 'dir');
  await assert.rejects(withInstallationStore(join(holder, 'installations'), 'development', async () => {}), /Unsafe/);
  const parent = join(directory, 'parent-link'); await symlink(directory, parent, 'dir');
  await assert.rejects(withInstallationStore(join(parent, 'installations'), 'development', async () => {}), /canonical/);
}));

test('npm internal links are safe but escaping links and extra state are rejected', () => fixture(async (directory, store) => {
  const path = await slot(store);
  await symlink('../dist/index.js', join(path, 'bin/internal'));
  await store.inspect('0.9.6-dev-abc');
  const outside = join(directory, 'credentials'); await writeFile(outside, 'preserve');
  await symlink(outside, join(path, 'bin/external'));
  await assert.rejects(store.inspect('0.9.6-dev-abc'), /escapes/);
  await rm(join(path, 'bin/external'));
  await writeFile(join(store.slot('0.9.6-dev-abc'), 'config.json'), 'preserve');
  await assert.rejects(store.inspect('0.9.6-dev-abc'), /Unrecognized/);
  assert.equal(await readFile(outside, 'utf8'), 'preserve');
}));

test('metadata writes reject links and root replacement invalidates the lease', () => fixture(async (directory, store) => {
  const outside = join(directory, 'outside'); await writeFile(outside, 'preserve');
  const marker = join(store.metadata, 'state.json'); await symlink(outside, marker);
  await assert.rejects(writeMetadata(marker, {}), /Unsafe/);
  assert.equal(await readFile(outside, 'utf8'), 'preserve');
  await rename(store.root, `${store.root}-old`);
  await mkdir(store.root);
  await assert.rejects(store.assertLocked(), /changed/);
}));

test('unrelated or tampered package identities are not cleanup candidates', () => fixture(async (_, store) => {
  const path = await slot(store);
  await writeFile(join(path, 'package.json'), JSON.stringify({ name: 'other', version: '0.9.6' }));
  await assert.rejects(store.inspect('0.9.6-dev-abc'), /identity/);
  await writeFile(join(path, 'package.json'), JSON.stringify({ name: '@opencorelabs/lucidity', version: '0.9.6' }));
  await store.recordPrepared('0.9.6-dev-abc', 'not-an-artifact');
  await assert.rejects(store.inspect('0.9.6-dev-abc'), /receipt/);
}));

test('historical source markers and retained archives require matching provenance', () => fixture(async (_, store) => {
  const { createHash } = await import('node:crypto');
  const name = '0.9.6-dev-abcdef01'; await slot(store, name);
  const path = store.slot(name), revision = 'abcdef01' + '0'.repeat(32);
  await writeFile(join(path, 'SOURCE_REVISION'), revision);
  await writeFile(join(path, 'lucidity.tgz'), 'archive');
  await writeMetadata(join(path, 'installation.json'), { commit: revision, archiveSha256: createHash('sha256').update('archive').digest('hex') });
  await store.inspect(name);
  await writeFile(join(path, 'lucidity.tgz'), 'changed');
  await assert.rejects(store.inspect(name), /differs from recorded/);
}));

test('replacing the lock directory cannot create a second maintenance owner', () => fixture(async (_, store) => {
  await rename(store.metadata, `${store.metadata}-old`); await mkdir(store.metadata);
  await assert.rejects(store.assertLocked(), /lock directory changed/);
}));
