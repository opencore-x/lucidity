import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { type ReleaseCatalog, type DaemonRelease } from '@lucidity/shared';
import { UpdateJournal } from './journal.js';
import { WorkAdmission } from './admission.js';
import { UpdateService } from './service.js';

const pair = generateKeyPairSync('ed25519');
const keys = { release: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() };
const now = Date.parse('2026-10-28T12:00:00Z');
const environment = { managed: true, platform: 'darwin-arm64', nodeVersion: '22.17.0', updateProtocol: 1, rolloutBucket: 0 };
const artifact = (version: string): DaemonRelease => ({ version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
  integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: ['darwin-arm64'], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 });
const catalog: ReleaseCatalog = {
  schema: 2, channel: 'stable', sequence: 1, issuedAt: '2026-10-28T00:00:00.000Z', expiresAt: '2026-11-04T00:00:00.000Z',
  minimumVersion: '0.9.5', withdrawnVersions: [], distributionPaused: false, serverProtocols: [1], rollout: { percent: 100, salt: 'first' },
  daemons: ['0.9.5', '0.10.0'].map((version) => ({ artifact: artifact(version), clientProtocols: [1], serverProtocols: [1], features: ['ask'] })),
  clients: [{ id: 'ios-new', generation: 1, platform: 'ios', appVersion: '1.0.0', protocols: [1], minimumDaemon: '0.9.5', recommendedDaemon: '0.10.0', supported: true }],
};
function signed(value: ReleaseCatalog) {
  const payload = Buffer.from(JSON.stringify(value));
  return JSON.stringify({ keyId: 'release', payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') });
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
function fixture(t: TestContext, policy = catalog) {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-update-service-'));
  const journal = new UpdateJournal(directory, { version: '0.9.5', stateEpoch: 1, channel: 'stable' });
  journal.acceptManifest(signed(policy), keys, now);
  const gate = new WorkAdmission(); gate.resume();
  const events: string[] = [];
  const host = {
    hasProcess: true, ready: true,
    async start(version: string) { events.push(`start:${version}`); this.hasProcess = true; this.ready = true; },
    async quiesce() { events.push('quiesce'); await gate.pause(); },
    async resume() { events.push('resume'); gate.resume(); },
    async stop() {
      assert.equal(gate.accepting, false); assert.equal(gate.activeCount, 0);
      events.push('stop'); this.hasProcess = false; this.ready = false;
    },
  };
  const options = { journal, host, keys, environment: () => environment, now: () => now,
    fetchCatalog: async (_signal: AbortSignal) => signed(policy),
    prepare: async (release: DaemonRelease, _signal: AbortSignal) => { events.push(`prepare:${release.version}`); },
  };
  const service = new UpdateService(options);
  t.after(async () => { await service.stop(); journal.close(); rmSync(directory, { recursive: true, force: true }); });
  return { service, options, journal, gate, events, host };
}

test('phone recommendation downloads while work runs, then drains and activates once', async (t) => {
  const f = fixture(t), preparing = deferred(), downloaded = deferred();
  f.journal.recordClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  f.options.prepare = async () => { assert.equal(f.gate.accepting, true); preparing.resolve(); await downloaded.promise; };
  const finish = f.gate.enter();
  const poll = f.service.poll();
  assert.equal(f.service.poll(), poll);
  await preparing.promise;
  downloaded.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(f.gate.accepting, false);
  assert.equal(f.events.includes('stop'), false);
  finish();
  await poll;
  assert.equal(f.journal.read().current.version, '0.10.0');
  assert.equal(f.gate.accepting, true);
  assert.equal(f.events.filter((event) => event === 'start:0.10.0').length, 1);
});

test('mandatory policy closes admission before download and still lets active work finish', async (t) => {
  const f = fixture(t), preparing = deferred(), downloaded = deferred();
  f.options.fetchCatalog = async () => signed({ ...catalog, sequence: 2, minimumVersion: '0.10.0' });
  f.options.prepare = async () => { assert.equal(f.gate.accepting, false); preparing.resolve(); await downloaded.promise; };
  const finish = f.gate.enter();
  const poll = f.service.poll();
  await preparing.promise;
  downloaded.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(f.events.includes('stop'), false);
  finish(); await poll;
  assert.equal(f.journal.read().current.version, '0.10.0');
});

test('failed catalog fetch keeps cached restrictions until a verified policy allows work again', async (t) => {
  const f = fixture(t);
  f.journal.acceptManifest(signed({ ...catalog, sequence: 2, minimumVersion: '0.10.0', distributionPaused: true }), keys, now);
  f.options.fetchCatalog = async () => { throw new Error('offline'); };
  await assert.rejects(f.service.poll(), /offline/);
  assert.equal(f.gate.accepting, false);
  assert.equal(f.events.some((event) => event.startsWith('prepare:')), false);
  f.options.fetchCatalog = async () => signed({ ...catalog, sequence: 3 });
  await f.service.poll();
  assert.equal(f.gate.accepting, true);
  assert.equal(f.journal.read().current.version, '0.9.5');
});

test('shutdown cancels preparation and exits the old daemon without activating', async (t) => {
  const f = fixture(t), preparing = deferred();
  f.journal.recordClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  f.options.prepare = async (_release, signal) => {
    preparing.resolve();
    await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('preparation cancelled')), { once: true }));
  };
  const poll = f.service.poll();
  const rejected = assert.rejects(poll, /preparation cancelled/);
  await preparing.promise;
  await f.service.stop(); await rejected;
  assert.equal(f.journal.read().current.version, '0.9.5');
  assert.equal(f.journal.read().pending, null);
  assert.equal(f.host.hasProcess, false);
});

test('a postponed staged transaction is rechecked and a dead daemon is booted with cached state', async (t) => {
  const f = fixture(t);
  f.journal.recordClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  f.journal.recordStaged(artifact('0.10.0'), environment, now);
  await f.service.poll();
  assert.equal(f.journal.read().current.version, '0.10.0');
  f.host.hasProcess = false; f.host.ready = false; await f.gate.pause();
  f.options.fetchCatalog = async () => { throw new Error('offline'); };
  await assert.rejects(f.service.poll(), /offline/);
  assert.equal(f.host.hasProcess, true);
  assert.equal(f.gate.accepting, true);
  assert.equal(f.events.filter((event) => event === 'start:0.10.0').length, 2);
});

test('an authenticated device report enrolls before selection and persists after disconnect', async (t) => {
  const f = fixture(t);
  await f.service.receiveClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  assert.equal(f.journal.read().current.version, '0.10.0');
  assert.deepEqual(f.journal.read().clients, [{ deviceId: 'iphone', releaseId: 'ios-new' }]);
  assert.equal(f.service.deviceStates()[0]?.state, 'ready');
  const events = [...f.events];
  await f.service.receiveClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  assert.deepEqual(f.events, events);
});

test('unknown reports wait for verified metadata and never authorize work or arbitrary installation', async (t) => {
  const f = fixture(t);
  await f.service.receiveClient({ deviceId: 'ipad', releaseId: 'ios-next' });
  assert.equal(f.journal.read().clients.length, 0);
  assert.equal(f.service.deviceStates()[0]?.state, 'unknown_release');
  f.options.fetchCatalog = async () => signed({ ...catalog, sequence: 2,
    clients: [...catalog.clients, { ...catalog.clients[0]!, id: 'ios-next', generation: 2 }] });
  await f.service.poll();
  assert.equal(f.journal.read().current.version, '0.10.0');
  assert.equal(f.journal.read().clients[0]?.releaseId, 'ios-next');
  assert.equal(f.service.deviceStates()[0]?.state, 'ready');
});

test('a newly connected device invalidates an incompatible download and receives another selection pass', async (t) => {
  const preparing = deferred(), downloaded = deferred();
  const policy: ReleaseCatalog = { ...catalog, sequence: 2,
    daemons: [{ ...catalog.daemons[0]!, clientProtocols: [1] }, { ...catalog.daemons[1]!, clientProtocols: [2] }],
    clients: [{ ...catalog.clients[0]!, protocols: [2] }, { ...catalog.clients[0]!, id: 'ios-old', generation: 2,
      protocols: [1], recommendedDaemon: '0.9.5' }],
  };
  const f = fixture(t, policy);
  f.options.prepare = async () => { preparing.resolve(); await downloaded.promise; };
  const first = f.service.receiveClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  const failed = assert.rejects(first, /not eligible|differs/);
  await preparing.promise;
  const second = f.service.receiveClient({ deviceId: 'ipad', releaseId: 'ios-old' });
  downloaded.resolve(); await failed; await second;
  assert.equal(f.journal.read().current.version, '0.9.5');
  assert.equal(f.journal.decision(environment, now).reason, 'compatibility_conflict');
  assert.equal(f.service.deviceStates().find((device) => device.deviceId === 'ipad')?.state, 'ready');
});
