import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { join, delimiter } from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { create } from 'tar';
import { withInstallationStore, writeMetadata, type InstallationStore } from './installationStore.js';
import { DevelopmentRefresh, type DevelopmentService } from './developmentRefresh.js';
const npmCli = [process.env.TEST_NPM_CLI, ...(process.env.PATH ?? '').split(delimiter).map(p => join(p, 'npm'))]
  .filter((p): p is string => !!p && existsSync(p)).map(p => realpathSync(p)).find(p => p.endsWith('npm-cli.js'))!;
if (!npmCli) throw new Error('Set TEST_NPM_CLI to an installed npm CLI');
async function packageFiles(path: string, content: string) {
  await mkdir(join(path, 'dist'), { recursive: true }); await mkdir(join(path, 'bin'), { recursive: true });
  await writeFile(join(path, 'package.json'), JSON.stringify({ name: '@opencorelabs/lucidity', version: '0.9.6', type: 'module' }));
  await writeFile(join(path, 'npm-shrinkwrap.json'), JSON.stringify({ name: '@opencorelabs/lucidity', version: '0.9.6', lockfileVersion: 3,
    packages: { '': { name: '@opencorelabs/lucidity', version: '0.9.6' } } }));
  await writeFile(join(path, 'dist/index.js'), content); await writeFile(join(path, 'bin/lucidity.js'), content);
}
async function fixture(run: (f: { store: InstallationStore; refresh: DevelopmentRefresh; service: DevelopmentService;
  live: { slot: string; healthy: boolean; loaded: boolean }; events: string[]; archive: (text: string) => Promise<string> }) => Promise<void>) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-dev-refresh-')));
  try { await withInstallationStore(join(directory, 'installations'), 'development', async store => {
    await packageFiles(join(store.slot('0.9.6-dev-old'), store.packageRelative()), 'old');
    const live = { slot: '0.9.6-dev-old', healthy: true, loaded: true }, events: string[] = [];
    const service: DevelopmentService = { inspect: async () => ({ ...live }), references: async () => [],
      quiesce: async () => { events.push('drained'); },
      activate: async slot => { events.push(`activate:${slot}`); live.slot = slot; live.healthy = true; },
      verify: async slot => { events.push(`ready:${slot}`); assert.equal(live.slot, slot); },
      resume: async () => { events.push('resumed'); } };
    await run({ store, live, events, service, refresh: new DevelopmentRefresh(store, service, 0), archive: async text => {
      await packageFiles(join(directory, 'package'), text);
      const path = join(directory, 'local.tgz'); await create({ file: path, cwd: directory, portable: true, gzip: true }, ['package']); return path;
    } });
  }); } finally { await rm(directory, { recursive: true, force: true }); }
}
test('real development package preparation, activation and repeated refreshes remain bounded', () => fixture(async f => {
  let archive = '';
  for (let n = 0; n < 4; n++) {
    archive = await f.archive(`build ${n}`);
    const prepared = await f.refresh.prepare(archive, '0.9.6', npmCli);
    const result = await f.refresh.activate();
    assert.equal(result.state.active, prepared.runtime.name); assert.ok(result.state.rollback);
    assert.deepEqual(result.cleanup?.errors, []);
    assert.equal((await readdir(f.store.root)).filter(n => !n.startsWith('.')).length, 2);
  }
  assert.equal(f.events.filter(e => e === 'drained').length, 4);
  const rollback = (await f.refresh.state()).rollback;
  await f.refresh.prepare(archive, '0.9.6', npmCli);
  await f.refresh.activate();
  assert.equal((await f.refresh.state()).rollback, rollback);
  assert.equal((await readdir(f.store.root)).filter(n => !n.startsWith('.')).length, 2);
}));
test('failed startup restores verified previous installation and prunes only after recovery', () => fixture(async f => {
  const { runtime } = await f.refresh.prepare(await f.archive('bad startup'), '0.9.6', npmCli);
  const verify = f.service.verify;
  f.service.verify = async (slot, nonce) => { if (slot === runtime.name) throw new Error('not ready'); return verify(slot, nonce); };
  await assert.rejects(f.refresh.activate(), /previous installation was restored/);
  assert.equal(f.live.slot, '0.9.6-dev-old');
  assert.equal((await f.refresh.state()).pending, undefined);
  assert.equal((await readdir(f.store.root)).filter(n => !n.startsWith('.')).length, 1);
}));
test('unsupported legacy drain retains the prepared candidate and never switches service', () => fixture(async f => {
  await f.refresh.prepare(await f.archive('candidate'), '0.9.6', npmCli);
  f.service.quiesce = async () => { throw new Error('legacy drain unavailable'); };
  await assert.rejects(f.refresh.activate(), /legacy drain/);
  assert.equal(f.live.slot, '0.9.6-dev-old'); assert.deepEqual(f.events, []);
  const cleanup = await f.refresh.cleanup();
  assert.equal(cleanup.deleted.length, 0); assert.equal((await f.refresh.state()).pending?.phase, 'prepared');
}));
test('restart resumes interrupted verification and a lost resume receipt without reactivation', () => fixture(async f => {
  const { runtime } = await f.refresh.prepare(await f.archive('candidate'), '0.9.6', npmCli);
  const state = await f.refresh.state(); state.pending!.phase = 'verifying'; f.live.slot = runtime.name;
  await writeMetadata(f.refresh.statePath, state);
  let lose = true;
  f.service.resume = async () => { if (lose) { lose = false; throw new Error('lost resume reply'); } };
  await assert.rejects(new DevelopmentRefresh(f.store, f.service).activate(), /lost resume/);
  assert.equal((await f.refresh.state()).active, runtime.name);
  assert.ok((await f.refresh.state()).resume);
  await new DevelopmentRefresh(f.store, f.service).activate();
  assert.equal((await f.refresh.state()).resume, undefined);
  assert.equal(f.events.some(e => e.startsWith('activate:')), false);
}));
test('legacy readiness import validates the exact installation and inventory does not alter state', () => fixture(async f => {
  const file = join(f.store.metadata, 'legacy.json');
  await writeMetadata(file, { phase: 'complete', at: new Date().toISOString(),
    candidate: join(f.store.slot('0.9.6-dev-old'), f.store.packageRelative(), 'dist/index.js') });
  await f.refresh.adoptRollback(file);
  const before = await readFile(f.refresh.statePath, 'utf8'); await f.refresh.cleanup(true);
  assert.equal(await readFile(f.refresh.statePath, 'utf8'), before);
  await writeMetadata(file, { phase: 'complete', at: new Date().toISOString(), candidate: '/outside/0.9.6/dist/index.js' });
  await assert.rejects(f.refresh.adoptRollback(file));
}));

test('cleanup retains an unresolved resume even after the service selects another installation', () => fixture(async f => {
  const { runtime } = await f.refresh.prepare(await f.archive('candidate'), '0.9.6', npmCli);
  f.service.resume = async () => { throw new Error('lost resume reply'); };
  await assert.rejects(f.refresh.activate(), /lost resume/);
  f.live.slot = '0.9.6-dev-old';
  const result = await new DevelopmentRefresh(f.store, f.service).cleanup();
  assert.deepEqual(result.errors, []);
  assert.equal(result.deleted.length, 0);
  assert.ok(result.retained.find(slot => slot.name === runtime.name)?.reasons.includes('development resume in progress'));
  assert.ok(existsSync(f.store.slot(runtime.name)));
  assert.equal((await f.refresh.state()).resume?.slot, runtime.name);
}));

/** Fails the health answers whose position (1 for the first) is listed. */
function slowHealth(service: DevelopmentService, ...failures: number[]) {
  const inspect = service.inspect;
  let asked = 0;
  service.inspect = async () => ({ ...await inspect(), ...(failures.includes(++asked) ? { healthy: false } : {}) });
}

test('one slow health answer at preparation does not cost the previous installation', () => fixture(async f => {
  slowHealth(f.service, 1);
  await f.refresh.prepare(await f.archive('candidate'), '0.9.6', npmCli);
  await f.refresh.activate();
  assert.equal((await f.refresh.state()).rollback, '0.9.6-dev-old');
  assert.ok(existsSync(f.store.slot('0.9.6-dev-old')));
}));

test('one slow health answer does not abandon a cleanup halfway', () => fixture(async f => {
  await packageFiles(join(f.store.slot('0.9.6-dev-stale'), f.store.packageRelative()), 'stale');
  slowHealth(f.service, 3);
  const report = await f.refresh.cleanup();
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.deleted, ['0.9.6-dev-stale']);
}));

test('a service that stays unhealthy still deletes nothing', () => fixture(async f => {
  await packageFiles(join(f.store.slot('0.9.6-dev-stale'), f.store.packageRelative()), 'stale');
  f.live.healthy = false;
  const report = await f.refresh.cleanup();
  assert.match(report.errors.join(), /verified healthy/);
  assert.ok(existsSync(f.store.slot('0.9.6-dev-stale')));
}));

/** One refresh, then another installation selected without the refresh knowing and the
 *  recorded rollback removed by hand. */
async function lostRollback(f: Parameters<Parameters<typeof fixture>[0]>[0]) {
  const { runtime } = await f.refresh.prepare(await f.archive('previous'), '0.9.6', npmCli);
  await f.refresh.activate();
  await packageFiles(join(f.store.slot('0.9.6-dev-manual'), f.store.packageRelative()), 'manual');
  f.live.slot = '0.9.6-dev-manual';
  await rm(f.store.slot('0.9.6-dev-old'), { recursive: true });
  return runtime.name;
}

test('a rollback missing from disk is reported and replaced instead of deleting the next fallback', () => fixture(async f => {
  const previous = await lostRollback(f);
  const before = await readFile(f.refresh.statePath, 'utf8');
  const inventory = await f.refresh.cleanup(true);
  assert.equal(await readFile(f.refresh.statePath, 'utf8'), before);
  assert.deepEqual(inventory.eligible, []);
  assert.match(inventory.errors.join(), /0\.9\.6-dev-old is missing.*would take its place/);
  const report = await f.refresh.cleanup();
  assert.deepEqual(report.deleted, []);
  assert.match(report.errors.join(), /0\.9\.6-dev-old is missing/);
  assert.equal((await f.refresh.state()).rollback, previous);
  assert.ok(existsSync(f.store.slot(previous)));
  assert.deepEqual((await f.refresh.cleanup()).errors, []);
}));

test('preparing after the rollback went missing keeps the replacement', () => fixture(async f => {
  const previous = await lostRollback(f);
  const { cleanup } = await f.refresh.prepare(await f.archive('next'), '0.9.6', npmCli);
  assert.match(cleanup.errors.join(), /is missing/);
  assert.equal((await f.refresh.state()).rollback, previous);
}));

test('a lost rollback with nothing to replace it keeps being reported', () => fixture(async f => {
  await f.refresh.prepare(await f.archive('candidate'), '0.9.6', npmCli);
  await f.refresh.activate();
  // A rollback gutted in place counts the same as one removed.
  await rm(join(f.store.slot('0.9.6-dev-old'), 'node_modules'), { recursive: true });
  for (let run = 0; run < 2; run++) {
    const report = await f.refresh.cleanup();
    assert.match(report.errors.join(), /Recorded rollback 0\.9\.6-dev-old is missing/);
    assert.equal((await f.refresh.state()).rollback, '0.9.6-dev-old');
  }
}));

test('failing to replace a lost rollback deletes nothing and says why', () => fixture(async f => {
  const previous = await lostRollback(f);
  f.service.inspect = async () => { throw new Error('service definition changed'); };
  const report = await f.refresh.cleanup();
  assert.deepEqual(report.errors, ['service definition changed']);
  assert.deepEqual(report.deleted, []);
  assert.ok(existsSync(f.store.slot(previous)));
}));
