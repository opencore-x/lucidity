import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readdir, realpath, symlink, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InstallationStore, withInstallationStore, writeMetadata } from './installationStore.js';
import { retainInstallations, type InstallationReferences } from './retention.js';
async function slot(s: InstallationStore, n: number) {
  const p = join(s.slot(`0.9.6-dev-${n}`), s.packageRelative());
  await mkdir(join(p, 'dist'), { recursive: true }); await mkdir(join(p, 'bin'));
  await writeFile(join(p, 'package.json'), JSON.stringify({ name: '@opencorelabs/lucidity', version: '0.9.6' }));
  await writeFile(join(p, 'dist/index.js'), 'fixture'); await writeFile(join(p, 'bin/lucidity.js'), 'fixture');
  await symlink('../dist/index.js', join(p, 'bin/internal'));
  return s.slot(`0.9.6-dev-${n}`);
}
async function fixture(run: (s: InstallationStore, refs: InstallationReferences) => Promise<void>) {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-retention-')));
  try { await withInstallationStore(join(parent, 'installations'), 'development', async s => {
    await run(s, { active: await slot(s, 1), healthy: true, references: [] });
  }); } finally { await rm(parent, { recursive: true, force: true }); }
}
const count = async (s: InstallationStore) => (await readdir(s.root)).filter(n => !n.startsWith('.')).length;
test('repeated successful activations retain active and one verified rollback', () => fixture(async (s, refs) => {
  for (let n = 2; n < 9; n++) {
    refs.rollback = refs.active; refs.active = await slot(s, n);
    const r = await retainInstallations(s, async () => refs);
    assert.deepEqual(r.errors, []); assert.equal(await count(s), 2);
    if (n > 2) { assert.equal(r.deleted.length, 1); assert.ok(r.reclaimedBytes > 0); }
  }
}));
test('dry-run changes no slots; configuration and child references stay protected', () => fixture(async (s, refs) => {
  const old = await slot(s, 2), child = await slot(s, 3); await slot(s, 4);
  refs.references = [{ path: join(old, 'node_modules/bin/cli'), reason: 'MCP config' },
    { path: join(child, 'node_modules/bin/codex'), reason: 'running child' }];
  const dry = await retainInstallations(s, async () => refs, { dryRun: true });
  assert.deepEqual(dry.eligible, ['0.9.6-dev-4']); assert.equal(await count(s), 4);
  const r = await retainInstallations(s, async () => refs);
  assert.deepEqual(r.deleted, ['0.9.6-dev-4']); assert.equal(await count(s), 3);
}));
test('a reference appearing during inventory is rechecked', () => fixture(async (s, refs) => {
  const late = await slot(s, 2); let reads = 0;
  const r = await retainInstallations(s, async () => ({ ...refs, references: ++reads >= 4
    ? [{ path: late, reason: 'new service reference' }] : [] }));
  assert.equal(r.deleted.length, 0); assert.equal(await count(s), 2);
}));
test('interrupted partial removal resumes after restart with dangling internal links', () => fixture(async (s, refs) => {
  await slot(s, 2);
  const failed = await retainInstallations(s, async () => refs, { remove: async p => {
    await rm(join(p, s.packageRelative(), 'dist/index.js')); throw new Error('simulated disk error');
  } });
  assert.match(failed.errors.join(), /simulated disk error/); assert.equal(failed.deleted.length, 0);
  s.close();
  await withInstallationStore(s.root, 'development', async restarted => {
    const r = await retainInstallations(restarted, async () => refs);
    assert.deepEqual(r.errors, []); assert.deepEqual(r.deleted, ['0.9.6-dev-2']);
    assert.equal((await readdir(s.root)).some(n => n.startsWith('.trash-')), false);
  });
}));
test('owned abandoned staging is cleaned; foreign staging and state are retained', () => fixture(async (s, refs) => {
  const stage = join(s.root, '.prepare-owned'); await mkdir(stage);
  await writeMetadata(join(stage, '.lucidity-stage.json'), { schema: 1, kind: s.kind });
  await mkdir(join(s.root, '.prepare-foreign')); await writeFile(join(s.root, 'credentials.json'), 'keep');
  const r = await retainInstallations(s, async () => refs);
  assert.deepEqual(r.deleted, ['.prepare-owned']); assert.equal(r.errors.length, 2);
  assert.equal(await readFile(join(s.root, 'credentials.json'), 'utf8'), 'keep');
}));
test('unhealthy daemon, failed reference inspection, escaping links and forged journals fail closed', () => fixture(async (s, refs) => {
  const old = await slot(s, 2);
  for (const read of [async () => ({ ...refs, healthy: false }), async () => { throw new Error('inspection unavailable'); }]) {
    const r = await retainInstallations(s, read); assert.equal(r.deleted.length, 0); assert.equal(r.errors.length, 1);
  }
  await symlink(s.metadata, join(old, s.packageRelative(), 'outside'));
  const unsafe = await retainInstallations(s, async () => refs);
  assert.equal(unsafe.deleted.length, 0); assert.match(unsafe.errors.join(), /escapes/);
  await writeMetadata(join(s.metadata, 'deletions.json'), { schema: 1, entries: [{ name: '../config',
    trash: '.trash-00000000-0000-0000-0000-000000000000', device: 1, inode: 2, allocatedBytes: 1 }] });
  const forged = await retainInstallations(s, async () => refs);
  assert.equal(forged.deleted.length, 0); assert.match(forged.errors.join(), /Invalid installation slot/);
}));

test('a recorded rollback that is not on disk is reported', () => fixture(async (s, refs) => {
  refs.rollback = s.slot('0.9.6-dev-gone');
  const report = await retainInstallations(s, async () => refs);
  assert.match(report.errors.join(), /Recorded rollback 0\.9\.6-dev-gone is missing/);
  assert.match(await readFile(join(s.metadata, 'cleanup-report.json'), 'utf8'), /dev-gone is missing/);
}));
