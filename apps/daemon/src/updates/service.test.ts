import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';
import { type ReleaseCatalog, type DaemonRelease } from '@lucidity/shared';
import { UpdateJournal } from './journal.js';
import { WorkAdmission } from './admission.js';
import { UpdateService } from './service.js';
import { withInstallationStore, type InstallationStore } from './installationStore.js';
import { retainInstallations } from './retention.js';
import { ProcessRuntimeHost } from './processHost.js';
import { DaemonLease } from '../daemonLease.js';
import { startHandoverControl, requestHandoverControl, waitForHandover } from './handoverControl.js';
import { createUpdateServiceLifetime } from './serviceLifetime.js';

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
  const options = { journal, host, keys,
    binding: (): { accountId: string; computerId: string } | undefined => ({ accountId: 'account', computerId: 'computer' }),
    liveCapabilities: () => ({ computerId: 'computer', features: ['shell-commands', 'shell-receipts'] }), environment: () => environment, now: () => now,
    fetchCatalog: async (_signal: AbortSignal) => signed(policy),
    prepare: async (release: DaemonRelease, _signal: AbortSignal) => { events.push(`prepare:${release.version}`); },
  };
  const service = new UpdateService(options);
  t.after(async () => { await service.stop(); journal.close(); rmSync(directory, { recursive: true, force: true }); });
  return { service, options, journal, gate, events, host, directory };
}

const handoverId = 'cd8c87f9-4450-4f5f-9929-d280bc8e2114';
const otherHandoverId = '89266b87-41a8-46ee-818a-2083b9916711';
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

test('completed cancellation survives service and journal restart without disturbing a newer handover', async t => {
  const f = fixture(t);
  await f.service.prepareHandover(handoverId);
  await f.service.cancelHandover(handoverId);
  await f.service.stop(); f.journal.close();
  const journal = new UpdateJournal(f.directory, { version: '0.9.5', stateEpoch: 1, channel: 'stable' });
  const service = new UpdateService({ ...f.options, journal });
  try {
    await service.prepareHandover(otherHandoverId);
    const events = [...f.events];
    await service.cancelHandover(handoverId); // Original reply was lost before restart.
    const control = await startHandoverControl(service);
    try { await waitForHandover(control.descriptor, 'cancel', handoverId, 5000); }
    finally { await control.close(); }
    assert.deepEqual(f.events, events);
    assert.deepEqual(journal.read().handover, { id: otherHandoverId });
    assert.equal(f.gate.accepting, false);
    await service.cancelHandover(otherHandoverId);
    await assert.rejects(service.prepareHandover(handoverId), /cancelled/);
  } finally { await service.stop(); journal.close(); }
});

test('incomplete cancellation replay cannot take a newer handover owner after restart', async t => {
  const f = fixture(t);
  await f.service.prepareHandover(handoverId);
  f.journal.releaseHandover(handoverId);
  await f.service.stop(); f.journal.close();
  const journal = new UpdateJournal(f.directory, { version: '0.9.5', stateEpoch: 1, channel: 'stable' });
  const service = new UpdateService({ ...f.options, journal });
  try {
    await service.prepareHandover(otherHandoverId);
    const events = [...f.events];
    await assert.rejects(service.cancelHandover(handoverId), /owner/);
    assert.deepEqual(f.events, events);
    assert.deepEqual(journal.read().handover, { id: otherHandoverId });
    assert.equal(journal.handoverCancellation(handoverId), 'released');
  } finally { await service.stop(); journal.close(); }
});

test('interrupted cancellation replays policy recovery after restart and never treats release as success', async t => {
  const f = fixture(t);
  await f.service.prepareHandover(handoverId);
  f.journal.releaseHandover(handoverId); // Crash boundary before recovery or its reply.
  await f.service.stop(); f.journal.close();
  for (const offline of [true, false]) {
    const journal = new UpdateJournal(f.directory, { version: '0.9.5', stateEpoch: 1, channel: 'stable' });
    let requests = 0;
    const service = new UpdateService({ ...f.options, journal, fetchCatalog: async signal => {
      requests++;
      if (offline) throw Error('catalog offline');
      return f.options.fetchCatalog(signal);
    } });
    try {
      assert.equal(journal.handoverCancellation(handoverId), 'released');
      assert.equal(requests, 0);
      if (offline) {
        await assert.rejects(service.cancelHandover(handoverId), /catalog offline/);
        assert.equal(journal.handoverCancellation(handoverId), 'released');
      } else {
        await service.cancelHandover(handoverId);
        assert.equal(journal.handoverCancellation(handoverId), 'complete');
        assert.equal(f.gate.accepting, true);
      }
      assert.equal(requests, 1);
    } finally { await service.stop(); journal.close(); }
  }
});

test('shutdown after cancellation releases ownership cannot persist a successful recovery receipt', async t => {
  const f = fixture(t), fetching = deferred(), finish = deferred();
  await f.service.prepareHandover(handoverId);
  f.options.fetchCatalog = async () => { fetching.resolve(); await finish.promise; return signed(catalog); };
  const cancelled = assert.rejects(f.service.cancelHandover(handoverId), /stopped during handover recovery/);
  await fetching.promise;
  const stopped = f.service.stop();
  finish.resolve(); await cancelled; await stopped;
  assert.equal(f.journal.handoverCancellation(handoverId), 'released');
  assert.equal(f.host.hasProcess, false);
});

test('lifetime shutdown closes helper control but retains the journal until active work drains', async t => {
  const f = fixture(t), finish = f.gate.enter(), disconnected = deferred();
  let control: Awaited<ReturnType<typeof startHandoverControl>> | undefined;
  const lifetime = createUpdateServiceLifetime({
    async publishControl() { control = await startHandoverControl(f.service); return control; },
    stopPolling() {}, stopConnection() { disconnected.resolve(); },
    stopService: () => f.service.stop(), closeJournal: () => f.journal.close(),
  });
  try {
    await lifetime.enableHandoverControl();
    assert.equal((await requestHandoverControl(control!.descriptor, 'prepare', handoverId)).state, 'pending');
    const stopped = lifetime.stop();
    await disconnected.promise;
    await assert.rejects(requestHandoverControl(control!.descriptor, 'prepare', handoverId));
    assert.equal(f.host.hasProcess, true);
    assert.throws(() => new UpdateJournal(f.directory, { version: '0.9.5', stateEpoch: 1, channel: 'stable' }));
    finish(); await stopped;
    assert.equal(f.host.hasProcess, false);
    const reopened = new UpdateJournal(f.directory, { version: '0.9.5', stateEpoch: 1, channel: 'stable' });
    try { assert.deepEqual(reopened.read().handover, { id: handoverId }); }
    finally { reopened.close(); }
  } finally { finish(); await lifetime.stop(); }
});

test('local control deadline retains durable ownership and stale preparation cannot survive cancellation', async t => {
  const f = fixture(t), finish = f.gate.enter();
  const control = await startHandoverControl(f.service);
  try {
    assert.equal((await requestHandoverControl(control.descriptor, 'prepare', handoverId)).state, 'pending');
    await assert.rejects(waitForHandover(control.descriptor, 'prepare', handoverId, 50), /deadline|timed out/);
    assert.deepEqual(f.journal.read().handover, { id: handoverId });
    assert.equal(f.gate.accepting, false);
    assert.equal(f.host.hasProcess, true);
    assert.equal((await requestHandoverControl(control.descriptor, 'prepare', otherHandoverId)).state, 'failed');
    finish();
    await waitForHandover(control.descriptor, 'prepare', handoverId);
    assert.equal(f.host.hasProcess, false);
    await waitForHandover(control.descriptor, 'cancel', handoverId);
    assert.equal(f.gate.accepting, true);
    assert.equal((await requestHandoverControl(control.descriptor, 'prepare', handoverId)).state, 'failed');
    await waitForHandover(control.descriptor, 'prepare', otherHandoverId);
    await waitForHandover(control.descriptor, 'cancel', handoverId); // replay cannot cancel the new owner
    assert.deepEqual(f.journal.read().handover, { id: otherHandoverId });
    assert.equal(f.host.hasProcess, false);
  } finally { finish(); await control.close(); }
});

test('restarted supervisor preserves handover ownership and reproves exit before replying', async t => {
  const f = fixture(t);
  await f.service.prepareHandover(handoverId);
  await f.service.stop(); f.journal.close();
  const journal = new UpdateJournal(f.directory, { version: '0.9.5', stateEpoch: 1, channel: 'stable' });
  const stops = f.events.filter(event => event === 'stop').length;
  const service = new UpdateService({ ...f.options, journal });
  try {
    await service.poll();
    assert.equal(f.host.hasProcess, false);
    await service.prepareHandover(handoverId);
    assert.equal(f.events.filter(event => event === 'stop').length, stops + 1);
    await service.poll();
    assert.equal(f.host.hasProcess, false);
    await assert.rejects(service.prepareHandover(otherHandoverId), /owns/);
    await assert.rejects(service.cancelHandover(otherHandoverId), /owner/);
    await service.cancelHandover(handoverId);
    assert.equal(journal.read().handover, undefined);
    assert.equal(f.gate.accepting, true);
  } finally { await service.stop(); journal.close(); }
});

test('recovered handover never accepts an old exit receipt while an orphan still owns the daemon', async t => {
  const f = fixture(t);
  f.journal.claimHandover(handoverId);
  const stop = f.host.stop.bind(f.host);
  f.host.stop = async () => { throw Error('orphan still owns daemon lease'); };
  const service = new UpdateService(f.options);
  try {
    await assert.rejects(service.prepareHandover(handoverId), /orphan/);
    await service.poll();
    assert.equal(f.gate.accepting, false);
    assert.equal(f.events.some(event => event.startsWith('start:')), false);
    assert.deepEqual(f.journal.read().handover, { id: handoverId });
    f.host.stop = stop;
    await service.cancelHandover(handoverId);
    assert.equal(f.gate.accepting, true);
  } finally { f.host.stop = stop; await service.stop(); }
});

test('failed handover persistence changes neither polling ownership nor runtime admission', async t => {
  const f = fixture(t), claim = f.journal.claimHandover.bind(f.journal);
  f.journal.claimHandover = () => { throw Error('journal disk failure'); };
  await assert.rejects(f.service.prepareHandover(handoverId), /disk failure/);
  assert.equal(f.events.length, 0);
  assert.equal(f.gate.accepting, true);
  f.journal.claimHandover = claim;
  await f.service.poll();
  assert.ok(f.events.includes('resume'));
});

test('failed durable cancellation stays parked and may retry before any recovery begins', async t => {
  const f = fixture(t), release = f.journal.releaseHandover.bind(f.journal);
  await f.service.prepareHandover(handoverId);
  f.journal.releaseHandover = () => { throw Error('journal disk failure'); };
  await assert.rejects(f.service.cancelHandover(handoverId), /disk failure/);
  await f.service.poll();
  assert.equal(f.host.hasProcess, false);
  assert.deepEqual(f.journal.read().handover, { id: handoverId });
  f.journal.releaseHandover = release;
  f.options.fetchCatalog = async () => {
    assert.equal(f.journal.read().handover, undefined);
    return signed(catalog);
  };
  await f.service.cancelHandover(handoverId);
  assert.equal(f.gate.accepting, true);
});

test('handover waits for active work, proves exit, and stays parked across polls and reports', async t => {
  const f = fixture(t), finish = f.gate.enter();
  const parked = f.service.prepareHandover(handoverId);
  assert.deepEqual(f.journal.read().handover, { id: handoverId });
  assert.equal(f.service.prepareHandover(handoverId), parked);
  await turn();
  assert.equal(f.gate.accepting, false);
  assert.equal(f.host.hasProcess, true);
  await assert.rejects(f.service.prepareHandover(otherHandoverId), /owns/);
  await assert.rejects(f.service.cancelHandover(otherHandoverId), /owner/);
  await assert.rejects(f.service.receiveClient({ deviceId: 'iphone', releaseId: 'ios-new' }), /handover/);
  await assert.rejects(f.service.receiveDoctor(repair), /handover/);
  assert.equal(f.journal.read().clients.length, 0);
  assert.equal(f.journal.read().doctor.length, 0);
  finish(); await parked;
  assert.equal(f.host.hasProcess, false);
  const events = [...f.events];
  await f.service.poll(); await f.service.poll();
  assert.deepEqual(f.events, events);
  assert.equal(f.service.prepareHandover(handoverId), parked);
  await f.service.cancelHandover(handoverId);
  assert.equal(f.host.hasProcess, true);
  assert.equal(f.gate.accepting, true);
});

test('handover aborts download without activating and gives cancellation a fresh signal', async t => {
  const f = fixture(t), preparing = deferred();
  f.journal.recordClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  let abortReplay: Promise<void> | undefined;
  f.options.prepare = async (_release, signal) => {
    preparing.resolve();
    await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => {
      abortReplay = f.service.prepareHandover(handoverId);
      reject(new Error('aborted download'));
    }, { once: true }));
  };
  const poll = f.service.poll(), failed = assert.rejects(poll, /aborted download/);
  await preparing.promise;
  const parked = f.service.prepareHandover(handoverId);
  assert.equal(abortReplay, parked);
  await parked; await failed;
  assert.equal(f.journal.read().current.version, '0.9.5');
  assert.equal(f.journal.read().pending, null);
  f.options.prepare = async (_release, signal) => { assert.equal(signal.aborted, false); };
  await f.service.cancelHandover(handoverId);
  assert.equal(f.journal.read().current.version, '0.10.0');
});

test('handover cancellation enrolls retained reports before choosing a runtime', async t => {
  const f = fixture(t);
  await f.service.prepareHandover(handoverId);
  await assert.rejects(f.service.receiveClient({ deviceId: 'iphone', releaseId: 'ios-new' }), /retained/);
  assert.deepEqual(f.journal.read().clients, []);
  assert.equal(f.journal.read().current.version, '0.9.5');
  await f.service.cancelHandover(handoverId);
  assert.deepEqual(f.journal.read().clients, [{ deviceId: 'iphone', releaseId: 'ios-new' }]);
  assert.equal(f.journal.read().current.version, '0.10.0');
});

test('handover retains each repair once and rejects conflicting IDs before recovery', async t => {
  const f = fixture(t, doctorCatalog);
  await f.service.prepareHandover(handoverId);
  await assert.rejects(f.service.receiveDoctor(repair), /retained/);
  await assert.rejects(f.service.receiveDoctor({ ...repair }), /retained/);
  await assert.rejects(f.service.receiveDoctor({ ...repair, deviceId: 'different-phone' }), /different request/);
  await assert.rejects(f.service.receiveDoctor({ ...repair, accountId: 'other-account' }), /paired computer/);
  assert.deepEqual(f.journal.read().doctor, []);
  await f.service.cancelHandover(handoverId);
  assert.equal(f.service.doctorStates().length, 1);
  assert.equal(f.service.doctorStates()[0]?.phase, 'ready');
  assert.equal(f.service.doctorStates()[0]?.deviceId, repair.deviceId);
});

test('replay cannot use pre-handover current status to reject a newly queued repair', async t => {
  const f = fixture(t, doctorCatalog);
  await f.service.poll();
  await f.service.prepareHandover(handoverId);
  await assert.rejects(f.service.receiveDoctor(repair), /retained/);
  await assert.rejects(f.service.receiveClient({ deviceId: 'ipad', releaseId: 'ios-new' }), /retained/);
  await f.service.cancelHandover(handoverId);
  assert.equal(f.service.doctorStates()[0]?.phase, 'ready');
  assert.equal(f.journal.read().current.version, '0.10.0');
  assert.equal(f.journal.read().clients.length, 2);
});

test('handover discards deferred inputs when the authenticated account changes or disconnects', async t => {
  for (const binding of [undefined, { accountId: 'different', computerId: 'computer' },
    { accountId: 'account', computerId: 'different' }]) {
    const f = fixture(t, doctorCatalog);
    await f.service.prepareHandover(handoverId);
    await assert.rejects(f.service.receiveClient({ deviceId: 'iphone', releaseId: 'ios-new' }), /retained/);
    await assert.rejects(f.service.receiveDoctor(repair), /retained/);
    f.options.binding = () => binding;
    await f.service.cancelHandover(handoverId);
    assert.deepEqual(f.journal.read().clients, []);
    assert.deepEqual(f.journal.read().doctor, []);
  }
});

test('handover report buffer is bounded and duplicate reports do not consume another slot', async t => {
  const f = fixture(t);
  await f.service.prepareHandover(handoverId);
  for (let i = 0; i < 256; i++)
    await assert.rejects(f.service.receiveClient({ deviceId: `phone-${i}`, releaseId: 'ios-new' }), /retained/);
  await assert.rejects(f.service.receiveClient({ deviceId: 'phone-0', releaseId: 'ios-new' }), /retained/);
  await assert.rejects(f.service.receiveClient({ deviceId: 'overflow', releaseId: 'ios-new' }), /Too many deferred/);
  assert.deepEqual(f.journal.read().clients, []);
  assert.equal(f.host.hasProcess, false);
});

test('handover never buffers an unbound device report for a later account', async t => {
  const f = fixture(t);
  await f.service.prepareHandover(handoverId);
  f.options.binding = () => undefined;
  await assert.rejects(f.service.receiveClient({ deviceId: 'iphone', releaseId: 'ios-new' }), /authenticated pairing/);
  f.options.binding = () => ({ accountId: 'account', computerId: 'computer' });
  await f.service.cancelHandover(handoverId);
  assert.deepEqual(f.journal.read().clients, []);
});

test('shutdown discards deferred reports without starting recovery', async t => {
  const f = fixture(t, doctorCatalog);
  await f.service.prepareHandover(handoverId);
  await assert.rejects(f.service.receiveDoctor(repair), /retained/);
  await f.service.stop();
  await assert.rejects(f.service.cancelHandover(handoverId), /stopping/);
  assert.deepEqual(f.journal.read().doctor, []);
  assert.equal(f.host.hasProcess, false);
});

test('retained repair survives an offline cancellation and finishes on the next policy poll', async t => {
  const f = fixture(t, doctorCatalog);
  await f.service.prepareHandover(handoverId);
  await assert.rejects(f.service.receiveDoctor(repair), /retained/);
  f.options.fetchCatalog = async () => { throw new Error('offline'); };
  await assert.rejects(f.service.cancelHandover(handoverId), /offline/);
  assert.equal(f.service.doctorStates()[0]?.phase, 'preparing');
  assert.equal(f.service.doctorStates()[0]?.problem, 'network');
  f.options.fetchCatalog = async () => signed(doctorCatalog);
  await f.service.poll();
  assert.equal(f.service.doctorStates()[0]?.phase, 'ready');
});

test('handover waits for activation to settle before draining the resulting child', async t => {
  const f = fixture(t), starting = deferred(), started = deferred();
  f.journal.recordClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  const start = f.host.start.bind(f.host);
  f.host.start = async version => { starting.resolve(); await started.promise; await start(version); };
  const poll = f.service.poll(); await starting.promise;
  const parked = f.service.prepareHandover(handoverId);
  await turn();
  assert.equal(f.events.filter(event => event === 'stop').length, 1);
  started.resolve(); await poll; await parked;
  assert.equal(f.journal.read().current.version, '0.10.0');
  assert.equal(f.journal.read().pending, null);
  assert.equal(f.host.hasProcess, false);
  assert.deepEqual(f.events.slice(-2), ['quiesce', 'stop']);
});

test('cancelling a handover refreshes signed restrictions before admitting work', async t => {
  const f = fixture(t);
  await f.service.prepareHandover(handoverId);
  f.options.fetchCatalog = async () => signed({ ...catalog, sequence: 2, minimumVersion: '0.10.0', distributionPaused: true });
  await f.service.cancelHandover(handoverId);
  assert.equal(f.host.hasProcess, true);
  assert.equal(f.gate.accepting, false);
  assert.equal(f.events.includes('resume'), false);
});

test('cancel waits for drain and its lost reply cannot cancel the next handover', async t => {
  const f = fixture(t), finish = f.gate.enter();
  const parked = f.service.prepareHandover(handoverId);
  const cancelled = f.service.cancelHandover(handoverId);
  assert.equal(f.service.cancelHandover(handoverId), cancelled);
  await assert.rejects(f.service.prepareHandover(handoverId), /transition/);
  await turn(); assert.equal(f.events.includes('resume'), false);
  finish(); await parked; await cancelled;
  await assert.rejects(f.service.prepareHandover(handoverId), /already cancelled/);
  await f.service.prepareHandover(otherHandoverId);
  assert.equal(f.service.cancelHandover(handoverId), cancelled);
  await cancelled;
  assert.equal(f.host.hasProcess, false);
});

test('failed handover drain remains owned and never authorizes child termination', async t => {
  const f = fixture(t), quiesce = f.host.quiesce.bind(f.host);
  f.host.quiesce = async () => { throw new Error('drain receipt missing'); };
  const parked = f.service.prepareHandover(handoverId);
  await assert.rejects(parked, /drain receipt/);
  assert.equal(f.events.includes('stop'), false);
  assert.equal(f.service.prepareHandover(handoverId), parked);
  await f.service.poll();
  await assert.rejects(f.service.prepareHandover(otherHandoverId), /owns/);
  f.host.quiesce = quiesce;
  await f.service.cancelHandover(handoverId);
  assert.equal(f.gate.accepting, true);
});

test('handover never reports success when child exit ownership cannot be proved', async t => {
  const f = fixture(t), stop = f.host.stop.bind(f.host);
  f.host.stop = async () => { throw new Error('daemon lease still held'); };
  await assert.rejects(f.service.prepareHandover(handoverId), /lease still held/);
  await f.service.poll();
  assert.equal(f.gate.accepting, false);
  assert.equal(f.host.hasProcess, true);
  f.host.stop = stop;
  await f.service.cancelHandover(handoverId);
});

test('shutdown during handover cancellation never restarts a child', async t => {
  const f = fixture(t), finish = f.gate.enter();
  const parked = f.service.prepareHandover(handoverId);
  const cancelled = assert.rejects(f.service.cancelHandover(handoverId), /stopping/);
  const stopped = f.service.stop();
  finish(); await parked; await cancelled; await stopped;
  assert.equal(f.host.hasProcess, false);
  assert.equal(f.events.some(event => event.startsWith('start:')), false);
  await assert.rejects(f.service.prepareHandover(otherHandoverId), /stopping/);
});

test('failed cancellation returns to normal policy retry and replays its original result', async t => {
  const f = fixture(t);
  await f.service.prepareHandover(handoverId);
  f.options.fetchCatalog = async () => { throw new Error('offline'); };
  const cancelled = f.service.cancelHandover(handoverId);
  await assert.rejects(cancelled, /offline/);
  assert.equal(f.service.cancelHandover(handoverId), cancelled);
  f.options.fetchCatalog = async () => signed(catalog);
  await f.service.poll();
  assert.equal(f.gate.accepting, true);
  await f.service.prepareHandover(otherHandoverId);
});

test('handover requested by a synchronous status callback waits for the full poll transaction', async t => {
  const f = fixture(t), fetched = deferred(), fetching = deferred();
  let parked: Promise<void> | undefined, locked = false;
  const options: ConstructorParameters<typeof UpdateService>[0] = f.options;
  options.transaction = async operation => {
    assert.equal(locked, false); locked = true;
    try { await operation(); } finally { locked = false; }
  };
  options.onStatus = () => { parked ??= f.service.prepareHandover(handoverId); };
  f.options.fetchCatalog = async () => { fetching.resolve(); await fetched.promise; return signed(catalog); };
  const poll = f.service.poll();
  await fetching.promise; await turn();
  assert.equal(f.events.includes('stop'), false);
  fetched.resolve(); await poll; await parked;
  assert.equal(f.host.hasProcess, false);
});

for (const localControl of [false, true]) test(`handover survives journal and host recreation before cancellation boots a new real IPC child (${localControl ? 'HTTP' : 'in-process'})`, async t => {
  const f = fixture(t), tracePath = join(f.directory, 'trace'), config = join(f.directory, 'config');
  const release = join(f.directory, 'finish-active-work');
  let locked = false;
  const trace = (): { event: string; pid: number }[] => readFileSync(tracePath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const createHost = () => new ProcessRuntimeHost({
    resolveRuntime: async version => {
      assert.equal(locked, true);
      return { entry: fileURLToPath(new URL('./__fixtures__/managedDaemon.ts', import.meta.url)), cwd: f.directory,
        env: { TEST_TRACE: tracePath, TEST_CONFIG: config, TEST_VERSION: version, TEST_WORK_MS: '150', TEST_WORK_RELEASE: release } };
    },
    assertStopped: () => { const lease = new DaemonLease(config); lease.close(); },
    execArgv: ['--import', import.meta.resolve('tsx')],
    startupTimeoutMs: 30_000, drainTimeoutMs: 5000, commandTimeoutMs: 5000,
  });
  let host = createHost(), journal = f.journal;
  const createService = () => new UpdateService({ ...f.options, host, journal,
    transaction: async operation => {
      assert.equal(locked, false); locked = true;
      try { await operation(); } finally { locked = false; }
    },
  });
  let service = createService();
  let control = localControl ? await startHandoverControl(service) : undefined;
  const helper = (action: 'prepare' | 'cancel') => new Promise<void>((resolve, reject) => {
    const child = fork(fileURLToPath(new URL('./__fixtures__/handoverClient.ts', import.meta.url)), [], {
      execArgv: ['--import', import.meta.resolve('tsx')], stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const timer = setTimeout(() => { child.kill(); reject(Error('Test helper timed out')); }, 15_000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(Error(`Test helper exited ${code}`)); });
    child.send([control!.descriptor, action, handoverId, 10_000]);
  });
  const prepare = () => control ? helper('prepare') : service.prepareHandover(handoverId);
  const cancel = () => control ? helper('cancel') : service.cancelHandover(handoverId);
  try {
    await service.poll();
    const firstPid = trace()[0]!.pid;
    const parked = prepare();
    void parked.catch(() => {});
    for (let attempt = 0; attempt < 500 && !trace().some(event => event.event === 'pause'); attempt++)
      await new Promise<void>(resolve => setTimeout(resolve, 10));
    assert.equal(trace().some(event => event.event === 'pause'), true);
    assert.equal(trace().some(event => event.event === 'work_finished'), false);
    assert.throws(() => new DaemonLease(config));
    writeFileSync(release, 'finish');
    await parked;
    assert.equal(host.hasProcess, false);
    assert.deepEqual(trace().map(event => event.event).slice(-3), ['pause', 'work_finished', 'shutdown']);
    const lease = new DaemonLease(config); lease.close();
    await service.poll();
    assert.equal(trace().filter(event => event.event === 'started_paused').length, 1);
    await control?.close(); await service.stop(); journal.close();
    journal = new UpdateJournal(f.directory, { version: '0.9.5', stateEpoch: 1, channel: 'stable' });
    host = createHost(); service = createService();
    control = localControl ? await startHandoverControl(service) : undefined;
    await service.poll(); await prepare();
    assert.equal(trace().filter(event => event.event === 'started_paused').length, 1);
    assert.equal(host.hasProcess, false);
    await cancel();
    const starts = trace().filter(event => event.event === 'started_paused');
    assert.equal(starts.length, 2);
    assert.notEqual(starts[1]!.pid, firstPid);
    assert.equal(host.ready, true);
  } finally { writeFileSync(release, 'finish'); await control?.close(); await service.stop(); journal.close(); }
});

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

const repair = { type: 'doctor_ensure' as const, protocol: 1 as const, id: '01900000-0000-7000-8000-000000000001',
  accountId: 'account', computerId: 'computer', deviceId: 'iphone', releaseId: 'ios-new', capability: 'shell-commands' as const };
const doctorCatalog: ReleaseCatalog = { ...catalog,
  clients: catalog.clients.map(entry => ({ ...entry, recommendedDaemon: '0.9.5' })),
  daemons: catalog.daemons.map((entry, i) => ({ ...entry, features: i ? ['shell-commands', 'shell-receipts'] : ['ask'] })),
};

test('Doctor coalesces missing-capability recovery, waits for work, and persists verified progress', async t => {
  const f = fixture(t, doctorCatalog), finish = f.gate.enter();
  const pending = f.service.receiveDoctor(repair);
  const duplicate = f.service.receiveDoctor(repair);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.service.doctorStates()[0]?.phase, 'waiting_for_work');
  assert.equal(f.gate.accepting, false);
  assert.equal(f.events.includes('stop'), false);
  finish(); await pending; await duplicate;
  assert.equal(f.service.doctorStates()[0]?.phase, 'ready');
  assert.equal(f.journal.read().doctor[0]?.id, repair.id);
  assert.equal(f.events.filter(event => event === 'prepare:0.10.0').length, 1);
  assert.equal(f.events.filter(event => event === 'start:0.10.0').length, 1);
});

test('Doctor rejects identity changes and unknown builds without preparing anything', async t => {
  const f = fixture(t, doctorCatalog);
  for (const bad of [{ ...repair, computerId: 'wrong' }, { ...repair, accountId: 'wrong' }])
    await assert.rejects(f.service.receiveDoctor(bad), /paired computer/);
  await f.service.receiveDoctor({ ...repair, releaseId: 'unpublished' });
  assert.equal(f.service.doctorStates()[0]?.problem, 'unknown_client');
  assert.equal(f.events.some(event => event.startsWith('prepare:')), false);
});

test('Doctor keeps intents pending offline, rejects untrusted catalogs and reports no compatible release', async t => {
  const f = fixture(t, doctorCatalog);
  f.options.fetchCatalog = async () => { throw new Error('offline'); };
  await assert.rejects(f.service.receiveDoctor(repair), /offline/);
  assert.equal(f.service.doctorStates()[0]?.phase, 'preparing');
  assert.equal(f.service.doctorStates()[0]?.problem, 'network');
  f.options.fetchCatalog = async () => '{}';
  await assert.rejects(f.service.poll());
  assert.equal(f.service.doctorStates()[0]?.problem, 'verification');
  assert.equal(f.events.some(event => event.startsWith('prepare:')), false);
  const g = fixture(t, { ...doctorCatalog, daemons: catalog.daemons });
  await g.service.receiveDoctor(repair);
  assert.equal(g.service.doctorStates()[0]?.problem, 'no_release');
});

test('Doctor requires actual live capabilities and reports rollback without replaying work', async t => {
  const f = fixture(t, doctorCatalog);
  f.options.liveCapabilities = () => ({ computerId: 'wrong-computer', features: ['shell-commands', 'shell-receipts'] });
  await f.service.receiveDoctor(repair);
  assert.equal(f.service.doctorStates()[0]?.phase, 'needs_action');
  assert.equal(f.service.doctorStates()[0]?.problem, 'startup');
  assert.equal(f.journal.read().current.version, '0.9.5');
  const g = fixture(t, doctorCatalog), start = g.host.start.bind(g.host);
  g.host.start = async version => { if (version === '0.10.0') throw new Error('failed startup'); await start(version); };
  await g.service.receiveDoctor(repair);
  assert.equal(g.journal.read().current.version, '0.9.5');
  assert.equal(g.service.doctorStates()[0]?.problem, 'startup');
});

test('saved Doctor requirements survive supervisor recreation before the requesting device reconnects', async t => {
  const f = fixture(t, doctorCatalog);
  f.journal.recordClient({ deviceId: repair.deviceId, releaseId: repair.releaseId });
  f.journal.saveDoctor({ ...repair, phase: 'preparing' });
  const recreated = new UpdateService(f.options);
  await recreated.poll();
  assert.equal(f.journal.read().current.version, '0.10.0');
  assert.equal(recreated.doctorStates()[0]?.phase, 'ready');
});

test('cold boot preserves a pending repair until compatible runtime selection finishes', async t => {
  for (const minimumVersion of ['0.9.5', '0.10.0']) {
    const f = fixture(t, { ...doctorCatalog, minimumVersion });
    await f.gate.pause(); f.host.hasProcess = false; f.host.ready = false;
    f.journal.recordClient({ deviceId: repair.deviceId, releaseId: repair.releaseId });
    f.journal.saveDoctor({ ...repair, phase: 'preparing' });
    await f.service.poll();
    assert.equal(f.journal.read().current.version, '0.10.0');
    assert.equal(f.service.doctorStates()[0]?.phase, 'ready');
    assert.equal(f.gate.accepting, true);
  }
});

test('cold boot with no capable release reports a repair blocker without staging an ineligible update', async t => {
  const f = fixture(t);
  await f.gate.pause(); f.host.hasProcess = false; f.host.ready = false;
  f.journal.recordClient({ deviceId: repair.deviceId, releaseId: repair.releaseId });
  f.journal.saveDoctor({ ...repair, phase: 'preparing' });
  await f.service.poll();
  assert.equal(f.journal.read().current.version, '0.9.5');
  assert.equal(f.journal.read().pending, null);
  assert.equal(f.service.doctorStates()[0]?.problem, 'no_release');
  assert.equal(f.events.some(event => event.startsWith('prepare:')), false);
});

test('Doctor retries a blocked repair with the same ID when a compatible release is published', async t => {
  const policy = { ...doctorCatalog, daemons: catalog.daemons }, f = fixture(t, policy);
  await f.service.receiveDoctor(repair);
  assert.equal(f.service.doctorStates()[0]?.problem, 'no_release');
  f.options.fetchCatalog = async () => signed({ ...policy, sequence: 2,
    daemons: [...policy.daemons, { ...doctorCatalog.daemons[1]!, artifact: artifact('0.11.0') }] });
  await f.service.receiveDoctor(repair);
  assert.equal(f.service.doctorStates()[0]?.phase, 'ready');
  assert.equal(f.journal.read().current.version, '0.11.0');
  assert.equal(f.journal.read().doctor.length, 1);
  assert.equal(f.journal.read().doctor[0]?.id, repair.id);
});

test('Doctor cannot skip candidate verification when the authenticated binding disconnects during startup', async t => {
  const f = fixture(t, doctorCatalog), start = f.host.start.bind(f.host);
  f.host.start = async version => { await start(version); f.options.binding = () => undefined; };
  await f.service.receiveDoctor(repair);
  assert.equal(f.journal.read().current.version, '0.9.5');
  assert.ok(f.journal.read().failedVersions.includes('0.10.0'));
});

test('one installation transaction covers preparation, readiness and nonfatal maintenance', async t => {
  const f = fixture(t); let locked = false;
  f.journal.recordClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  const options: ConstructorParameters<typeof UpdateService>[0] = f.options;
  options.transaction = async operation => { assert.equal(locked, false); locked = true;
    try { await operation(); } finally { locked = false; } };
  options.prepare = async () => { assert.equal(locked, true); };
  let maintained = 0;
  options.maintain = async () => {
    assert.equal(locked, true); assert.equal(f.host.ready, true);
    assert.equal(f.journal.read().current.version, '0.10.0');
    assert.equal(f.journal.read().previous?.version, '0.9.5'); maintained++;
    throw new Error('cleanup failed');
  };
  await f.service.poll();
  assert.equal(maintained, 1); assert.equal(locked, false);
  assert.equal(f.journal.read().pending, null); assert.equal(f.gate.accepting, true);
  assert.equal(f.events.includes('start:0.9.5'), false);
});

for (const fail of [false, true]) test(`managed retention follows the verified journal after ${fail ? 'rollback' : 'activation'}`, async t => {
  const f = fixture(t), root = join(realpathSync(f.directory), 'runtimes');
  const prepareSlot = (version: string) => {
    const pkg = join(root, version, 'runtime'); mkdirSync(join(pkg, 'dist'), { recursive: true }); mkdirSync(join(pkg, 'bin'));
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@opencorelabs/lucidity', version }));
    writeFileSync(join(pkg, 'dist/index.js'), 'fixture'); writeFileSync(join(pkg, 'bin/lucidity.js'), 'fixture');
  };
  await withInstallationStore(root, 'managed', async () => { for (const v of ['0.9.3', '0.9.4', '0.9.5']) prepareSlot(v); });
  let lease: InstallationStore | undefined;
  const options: ConstructorParameters<typeof UpdateService>[0] = f.options;
  options.transaction = action => withInstallationStore(root, 'managed', async store => { lease = store; try { await action(); } finally { lease = undefined; } });
  options.prepare = async release => { assert.ok(lease); prepareSlot(release.version); };
  const start = f.host.start.bind(f.host);
  if (fail) f.host.start = async version => { if (version === '0.10.0') throw new Error('bad startup'); await start(version); };
  let cleaned = false;
  options.maintain = async () => {
    const result = await retainInstallations(lease!, async () => {
      const state = f.journal.read(); assert.equal(state.pending, null);
      return { healthy: f.host.ready, active: join(root, state.current.version),
        rollback: state.previous ? join(root, state.previous.version) : undefined,
        references: [{ path: join(root, '0.9.4'), reason: 'pinned supervisor' }] };
    });
    if (process.getuid) assert.deepEqual(result.errors, []);
    else {
      assert.deepEqual(result.errors, ['Automatic installation cleanup requires a verified owner ACL implementation on this platform']);
      assert.deepEqual(result.deleted, []);
    }
    cleaned = true;
  };
  f.journal.recordClient({ deviceId: 'iphone', releaseId: 'ios-new' });
  await f.service.poll();
  assert.equal(cleaned, true);
  assert.deepEqual(readdirSync(root).filter(n => !n.startsWith('.')).sort(), !process.getuid
    ? ['0.10.0', '0.9.3', '0.9.4', '0.9.5'] : fail ? ['0.9.4', '0.9.5'] : ['0.10.0', '0.9.4', '0.9.5']);
});
