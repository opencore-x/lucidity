import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ComputerHelloSchema, ComputerPresenceSchema, type DaemonReleaseManifest, type DaemonUpdateStatus } from '@lucidity/shared';
import { fullRuntime } from './__fixtures__/fullRuntime.js';
import { DaemonLease } from '../daemonLease.js';
import { UpdateJournal } from './journal.js';
import { ProcessRuntimeHost, type RuntimeHost } from './processHost.js';
import { UpdateSupervisor } from './supervisor.js';

const pair = generateKeyPairSync('ed25519');
const keys = { release: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() };
const now = Date.parse('2026-10-28T12:00:00Z');
const bootstrap = { version: '0.9.5', stateEpoch: 1, channel: 'stable' as const };
const environment = { managed: true, platform: 'darwin-arm64', nodeVersion: '22.17.0', updateProtocol: 1, rolloutBucket: 0 };
const policy: DaemonReleaseManifest = {
  schema: 1, channel: 'stable', sequence: 1, issuedAt: '2026-10-28T00:00:00Z', expiresAt: '2026-11-04T00:00:00Z',
  minimumVersion: '0.10.0', withdrawnVersions: [], rollout: { percent: 100, salt: 'first' },
  release: { version: '0.10.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.10.0.tgz',
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: ['darwin-arm64'], nodeMinimum: '22.13.0', stateEpoch: 1, updateProtocol: 1 },
};
function signed(value = policy) {
  const payload = Buffer.from(JSON.stringify(value));
  return JSON.stringify({ keyId: 'release', payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') });
}
async function fixture(run: (context: {
  supervisor: UpdateSupervisor; journal: UpdateJournal; host: ProcessRuntimeHost;
  trace: () => { event: string; pid: number; version: string }[];
  statuses: DaemonUpdateStatus[]; stage: () => void;
}) => Promise<void>, modes: Record<string, string> = {}, workMs = '') {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-supervisor-'));
  const tracePath = join(directory, 'trace');
  const journal = new UpdateJournal(join(directory, 'updates'), bootstrap);
  const statuses: DaemonUpdateStatus[] = [];
  const trace = () => existsSync(tracePath) ? readFileSync(tracePath, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const host = new ProcessRuntimeHost({
    resolveRuntime: async (version) => ({ entry: fileURLToPath(new URL('./__fixtures__/managedDaemon.ts', import.meta.url)), cwd: directory,
      env: { TEST_TRACE: tracePath, TEST_CONFIG: join(directory, 'config'), TEST_VERSION: version, TEST_MODE: modes[version] ?? '', TEST_WORK_MS: workMs,
        TEST_CAPABILITIES: modes[version] === 'full_features' ? JSON.stringify(fullRuntime.features) : '' } }),
    assertStopped: () => { const lease = new DaemonLease(join(directory, 'config')); lease.close(); },
    execArgv: ['--import', import.meta.resolve('tsx')], startupTimeoutMs: 30_000, commandTimeoutMs: 500, drainTimeoutMs: 2_000,
  });
  const supervisor = new UpdateSupervisor(journal, host, { environment, now: () => now, onStatus: (status) => statuses.push(status) });
  try {
    await run({ supervisor, journal, host, trace, statuses, stage: () => {
      journal.acceptManifest(signed(), keys, now);
      journal.recordStaged(policy.release!, environment, now);
    } });
  } finally {
    for (const pid of new Set<number>(trace().map((event) => event.pid))) { try { process.kill(pid, 'SIGKILL'); } catch {} }
    await host.stop().catch(() => {});
    journal.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

test('the fully equipped daemon announces every feature through hello and presence', () => {
  const hello = ComputerHelloSchema.parse({ type: 'computer_hello', id: 'fixture-computer', name: 'Mac', runtime: fullRuntime });
  const presence = ComputerPresenceSchema.parse({ type: 'presence', daemonConnected: true, runtime: hello.runtime });
  assert.ok(fullRuntime.features.length > 64);
  assert.deepEqual(presence.runtime?.features, fullRuntime.features);
});

test('supervisor drains real work, activates a paused candidate, verifies it and opens admission', () => fixture(async ({ supervisor, journal, host, trace, statuses, stage }) => {
  assert.equal(await supervisor.boot(), 'started');
  assert.equal(host.capabilities, undefined);
  stage();
  assert.equal(await supervisor.activateStaged(), 'updated');
  assert.deepEqual(host.capabilities, { computerId: 'fixture-computer', features: fullRuntime.features });
  const events = trace();
  assert.ok(events.findIndex((event) => event.event === 'work_finished') < events.findIndex((event) => event.event === 'shutdown'));
  assert.ok(events.findIndex((event) => event.event === 'shutdown') < events.findIndex((event) => event.version === '0.10.0'));
  assert.deepEqual(events.filter((event) => event.version === '0.10.0').map((event) => event.event).slice(0, 3), ['started_paused', 'relay_ready', 'resume']);
  assert.equal(journal.read().current.version, '0.10.0');
  assert.equal(journal.read().previous?.version, '0.9.5');
  assert.equal(journal.recoveryAction(), 'none');
  assert.ok(statuses.some((status) => status.phase === 'waiting_for_work'));
  assert.equal(statuses.at(-1)?.phase, 'current');
}, { '0.10.0': 'full_features' }, '150'));

test('failed candidate rolls back to a real fallback process and keeps unsupported work paused', () => fixture(async ({ supervisor, journal, host, trace, stage }) => {
  await supervisor.boot();
  stage();
  assert.equal(await supervisor.activateStaged(), 'rolled_back');
  assert.deepEqual(host.capabilities, { computerId: 'fixture-computer', features: fullRuntime.features });
  assert.equal(journal.read().current.version, '0.9.5');
  assert.deepEqual(journal.read().failedVersions, ['0.10.0']);
  assert.equal(journal.allowNewWork(), false);
  const fallbackPid = trace().at(-1)!.pid;
  assert.deepEqual(trace().filter((event) => event.pid === fallbackPid).map((event) => event.event), ['started_paused', 'relay_ready']);
}, { '0.9.5': 'full_features', '0.10.0': 'fail_relay' }));

test('unconfirmed old-process death prevents selecting or starting the replacement', () => fixture(async ({ supervisor, journal, trace, stage }) => {
  await supervisor.boot();
  stage();
  await assert.rejects(supervisor.activateStaged(), /recovery could not finish/);
  assert.equal(journal.read().current.version, '0.9.5');
  assert.equal(journal.read().pending?.phase, 'rolling_back');
  assert.equal(trace().some((event) => event.version === '0.10.0'), false);
}, { '0.9.5': 'hold_shutdown' }));

test('restart during activation conservatively boots the previous version, not the candidate', () => fixture(async ({ supervisor, journal, trace, stage }) => {
  stage(); journal.beginActivation(environment, now); journal.selectCandidate();
  assert.equal(await supervisor.boot(), 'rolled_back');
  assert.equal(journal.read().current.version, '0.9.5');
  assert.deepEqual([...new Set(trace().map((event) => event.version))], ['0.9.5']);
}));

test('failed recovery persists manual-recovery state and subsequent boot never retries it', () => fixture(async ({ supervisor, journal, trace, stage }) => {
  stage(); journal.beginActivation(environment, now); journal.selectCandidate();
  await assert.rejects(supervisor.boot(), /exited/);
  assert.equal(journal.recoveryAction(), 'manual_recovery');
  const count = trace().length;
  await assert.rejects(supervisor.boot(), /manual recovery/);
  assert.equal(trace().length, count);
}, { '0.9.5': 'fail_start' }));

test('lost resume receipt after commit never rolls back potentially active new-version work', () => fixture(async ({ journal, host, stage }) => {
  const wrapper: RuntimeHost = { start: (version) => host.start(version), stop: () => host.stop(), quiesce: () => host.quiesce(),
    async resume() { await host.resume(); if (journal.read().current.version === '0.10.0') throw new Error('lost resume receipt'); } };
  const supervisor = new UpdateSupervisor(journal, wrapper, { environment, now: () => now });
  await supervisor.boot(); stage();
  await assert.rejects(supervisor.activateStaged(), /lost resume receipt/);
  assert.equal(journal.read().current.version, '0.10.0');
  assert.equal(journal.recoveryAction(), 'none');
  assert.deepEqual(journal.read().failedVersions, []);
}));

test('policy changed while draining prevents activation and resumes the compatible old process', () => fixture(async ({ journal, host, stage, trace }) => {
  const wrapper: RuntimeHost = { start: (version) => host.start(version), stop: () => host.stop(), resume: () => host.resume(),
    async quiesce() {
      await host.quiesce();
      journal.acceptManifest(signed({ ...policy, sequence: 2, minimumVersion: '0.9.5', release: null, withdrawnVersions: ['0.10.0'] }), keys, now);
    } };
  const supervisor = new UpdateSupervisor(journal, wrapper, { environment, now: () => now, onStatus: () => { throw new Error('UI unavailable'); } });
  await supervisor.boot(); stage();
  await assert.rejects(supervisor.activateStaged(), /no longer eligible/);
  assert.equal(journal.read().pending?.phase, 'staged');
  assert.equal(journal.read().current.version, '0.9.5');
  assert.equal(trace().some((event) => event.event === 'shutdown'), false);
  assert.equal(trace().at(-1)?.event, 'resume');
}));
