import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DaemonLease } from '../daemonLease.js';
import { migrateStandalone } from './migration.js';
import { macJobLoaded } from './macBootstrapService.js';

async function fixture(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'doctor-migration-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const legacyPath = join(directory, 'legacy.plist');
  await writeFile(legacyPath, 'original service');
  let legacyLoaded = false, managedLoaded = false, installs = 0, prepares = 0;
  const options = { directory, configPath: join(directory, 'bootstrap.json'), legacyPath, daemonDirectory: join(directory, 'daemon'),
    legacyLoaded: async () => legacyLoaded, managedLoaded: async () => managedLoaded,
    managedDefinitionExists: async () => false,
    prepare: async () => { prepares++; },
    install: async () => { installs++; managedLoaded = true; return 'registered'; },
  };
  return { options, counts: () => ({ installs, prepares }), legacy: (v: boolean) => { legacyLoaded = v; }, managed: (v: boolean) => { managedLoaded = v; } };
}

test('stopped standalone migration retains service bytes and retries lost registration acknowledgements', async t => {
  const f = await fixture(t);
  f.options.install = async () => { f.managed(true); throw new Error('lost acknowledgement'); };
  await assert.rejects(migrateStandalone(f.options), /lost acknowledgement/);
  assert.equal(await readFile(join(f.options.directory, 'standalone.plist'), 'utf8'), 'original service');
  await assert.rejects(readFile(f.options.legacyPath), { code: 'ENOENT' });
  assert.match(await migrateStandalone(f.options), /registered/);
  assert.equal(JSON.parse(await readFile(join(f.options.directory, 'migration.json'), 'utf8')).phase, 'registered');
});

test('loaded legacy and live daemon leases cannot be replaced or interpreted as idle', async t => {
  const f = await fixture(t); f.legacy(true);
  await assert.rejects(migrateStandalone(f.options), /safe drain boundary/);
  assert.deepEqual(f.counts(), { installs: 0, prepares: 0 });
  f.legacy(false);
  const lease = new DaemonLease(f.options.daemonDirectory);
  try { await assert.rejects(migrateStandalone(f.options), /already running/); }
  finally { lease.close(); }
  assert.equal(await readFile(f.options.legacyPath, 'utf8'), 'original service');
  assert.equal(f.counts().installs, 0);
});

test('desktop migration verifies preparation before draining and awaits standalone exit', async t => {
  const f = await fixture(t);
  f.legacy(true);
  const events: string[] = [];
  const options = { ...f.options,
    prepare: async (): Promise<void> => { events.push('prepare'); throw new Error('Catalog unavailable'); },
    drainLegacy: async () => { events.push('drain'); },
  };
  await assert.rejects(migrateStandalone(options), /Catalog unavailable/);
  assert.deepEqual(events, ['prepare']);
  options.prepare = async () => { events.push('prepare'); };
  await assert.rejects(migrateStandalone(options), /Service ownership changed/);
  assert.equal(await readFile(f.options.legacyPath, 'utf8'), 'original service');
  assert.equal(f.counts().installs, 0);
  options.drainLegacy = async () => { events.push('drain'); f.legacy(false); };
  assert.equal(await migrateStandalone(options), 'registered');
  assert.deepEqual(events, ['prepare', 'prepare', 'drain', 'prepare', 'drain']);
  assert.equal(f.counts().installs, 1);
});

test('untrusted preparation leaves standalone ownership intact; failed registration restores it', async t => {
  const f = await fixture(t);
  f.options.prepare = async () => { throw new Error('untrusted catalog'); };
  await assert.rejects(migrateStandalone(f.options), /untrusted/);
  assert.equal(await readFile(f.options.legacyPath, 'utf8'), 'original service');
  f.options.prepare = async () => {};
  f.options.install = async () => { throw new Error('registration failed'); };
  await assert.rejects(migrateStandalone(f.options), /registration failed/);
  assert.equal(await readFile(f.options.legacyPath, 'utf8'), 'original service');
  assert.equal(JSON.parse(await readFile(join(f.options.directory, 'migration.json'), 'utf8')).phase, 'restored');
  f.options.install = async () => { f.managed(true); return 'registered'; };
  assert.equal(await migrateStandalone(f.options), 'registered');
});

test('resuming a detached transaction checks service bytes and installation identity', async t => {
  const f = await fixture(t);
  f.options.install = async () => { f.managed(true); throw new Error('crash'); };
  await assert.rejects(migrateStandalone(f.options), /crash/);
  f.managed(false);
  await assert.rejects(migrateStandalone({ ...f.options, configPath: '/another/bootstrap.json' }), /another installation/);
  await writeFile(join(f.options.directory, 'standalone.plist'), 'changed');
  await assert.rejects(migrateStandalone(f.options), /changed/);
  await assert.rejects(readFile(f.options.legacyPath), { code: 'ENOENT' });
});

test('failed service start never restores a competing login definition beside the supervisor', async t => {
  const f = await fixture(t);
  let definitionExists = false;
  f.options.managedDefinitionExists = async () => definitionExists;
  f.options.install = async () => { definitionExists = true; throw new Error('start failed after registration'); };
  await assert.rejects(migrateStandalone(f.options), /start failed/);
  await assert.rejects(readFile(f.options.legacyPath), { code: 'ENOENT' });
  assert.equal(await readFile(join(f.options.directory, 'standalone.plist'), 'utf8'), 'original service');
  f.options.install = async () => { f.managed(true); return 'registered'; };
  assert.equal(await migrateStandalone(f.options), 'registered');
});

test('an unrelated unloaded managed definition cannot displace standalone ownership', async t => {
  const f = await fixture(t);
  f.options.managedDefinitionExists = async () => true;
  await assert.rejects(migrateStandalone(f.options), /unrelated managed/);
  assert.equal(await readFile(f.options.legacyPath, 'utf8'), 'original service');
  assert.deepEqual(f.counts(), { installs: 0, prepares: 0 });
});

test('ambiguous launchd inspection cannot detach or restore a competing standalone service', async t => {
  for (const stage of ['before-detach', 'before-restore']) {
    const f = await fixture(t);
    const error = Object.assign(Error('inspection failed'), {
      code: 5, stderr: 'Could not find service "my.lucidity.updater" in domain for user gui: 501',
    });
    const inspect = () => macJobLoaded(501, 'my.lucidity.updater', async () => { throw error; });
    if (stage === 'before-detach') f.options.managedLoaded = inspect;
    else f.options.install = async () => { f.options.managedLoaded = inspect; throw Error('uncertain registration'); };
    await assert.rejects(migrateStandalone(f.options), e => e === error);
    if (stage === 'before-detach') {
      assert.equal(await readFile(f.options.legacyPath, 'utf8'), 'original service');
      assert.deepEqual(f.counts(), { installs: 0, prepares: 0 });
    } else {
      await assert.rejects(readFile(f.options.legacyPath), { code: 'ENOENT' });
      assert.equal(await readFile(join(f.options.directory, 'standalone.plist'), 'utf8'), 'original service');
      assert.equal(JSON.parse(await readFile(join(f.options.directory, 'migration.json'), 'utf8')).phase, 'installing');
    }
  }
});

test('completed migration can re-register an unloaded service using its verified backup', async t => {
  const f = await fixture(t);
  assert.equal(await migrateStandalone(f.options), 'registered');
  f.managed(false);
  f.options.managedDefinitionExists = async () => true;
  assert.equal(await migrateStandalone(f.options), 'registered');
  assert.deepEqual(f.counts(), { prepares: 2, installs: 2 });
  assert.equal(await readFile(join(f.options.directory, 'standalone.plist'), 'utf8'), 'original service');
  await assert.rejects(readFile(f.options.legacyPath), { code: 'ENOENT' });
});

test('completed migration rejects an altered backup before re-registering', async t => {
  const f = await fixture(t);
  await migrateStandalone(f.options);
  f.managed(false);
  await writeFile(join(f.options.directory, 'standalone.plist'), 'changed service');
  await assert.rejects(migrateStandalone(f.options), /Standalone service changed/);
  assert.equal(f.counts().installs, 1);
  await assert.rejects(readFile(f.options.legacyPath), { code: 'ENOENT' });
});

test('failed re-registration preserves completed migration without restoring an obsolete service', async t => {
  const f = await fixture(t);
  await migrateStandalone(f.options);
  f.managed(false);
  f.options.install = async () => { throw Error('registration unavailable'); };
  await assert.rejects(migrateStandalone(f.options), /registration unavailable/);
  await assert.rejects(readFile(f.options.legacyPath), { code: 'ENOENT' });
  assert.equal(JSON.parse(await readFile(join(f.options.directory, 'migration.json'), 'utf8')).phase, 'registered');
  f.options.install = async () => { f.managed(true); return 'registered'; };
  assert.equal(await migrateStandalone(f.options), 'registered');
});

test('re-registration preserves a standalone definition that reappeared after migration', async t => {
  const f = await fixture(t);
  await migrateStandalone(f.options);
  f.managed(false);
  await writeFile(f.options.legacyPath, 'original service');
  await assert.rejects(migrateStandalone(f.options), /reappeared/);
  assert.equal(await readFile(f.options.legacyPath, 'utf8'), 'original service');
  assert.equal(f.counts().installs, 1);
});
