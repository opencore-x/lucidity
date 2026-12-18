import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { type ReleaseCatalog, type CompatibleDaemon } from '@lucidity/shared';
import { UpdateJournal } from './journal.js';
import { fullRuntime } from './__fixtures__/fullRuntime.js';

const pair = generateKeyPairSync('ed25519');
const keys = { release: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() };
const now = Date.parse('2026-10-28T12:00:00Z');
const bootstrap = { version: '0.9.5', stateEpoch: 1, channel: 'stable' as const };
const environment = { managed: true, platform: 'darwin-arm64', nodeVersion: '22.17.0', updateProtocol: 1, rolloutBucket: 0 };
function daemon(version: string, clientProtocols: number[]): CompatibleDaemon {
  return { artifact: { version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: ['darwin-arm64'], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 },
    clientProtocols, serverProtocols: [1], features: ['ask'] };
}
const catalog: ReleaseCatalog = {
  schema: 2, channel: 'stable', sequence: 1, issuedAt: '2026-10-28T00:00:00.000Z', expiresAt: '2026-11-04T00:00:00.000Z',
  minimumVersion: '0.9.5', withdrawnVersions: [], distributionPaused: false, serverProtocols: [1], rollout: { percent: 100, salt: 'first' },
  daemons: [daemon('0.9.5', [1]), { ...daemon('0.10.0', [1, 2]), features: fullRuntime.features }],
  clients: [
    { id: 'ios-old', generation: 1, platform: 'ios', appVersion: '1.0.0', protocols: [1], minimumDaemon: '0.9.5', recommendedDaemon: '0.9.5', supported: true },
    { id: 'ios-new', generation: 2, platform: 'ios', appVersion: '1.1.0', protocols: [2], minimumDaemon: '0.10.0', recommendedDaemon: '0.10.0', supported: true },
  ],
};
function signed(value: unknown = catalog) {
  const payload = Buffer.from(JSON.stringify(value));
  return JSON.stringify({ keyId: 'release', payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') });
}
const ipad = { deviceId: 'ipad', releaseId: 'ios-old' };
const iphone = { deviceId: 'iphone', releaseId: 'ios-new' };
function fixture(run: (journal: UpdateJournal, directory: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-update-devices-'));
  const journal = new UpdateJournal(directory, bootstrap);
  try { journal.acceptManifest(signed(), keys, now); run(journal, directory); }
  finally { journal.close(); rmSync(directory, { recursive: true, force: true }); }
}

test('client-triggered target survives updater restart and late reports from an older device', () => fixture((journal, directory) => {
  journal.recordClient(ipad);
  assert.equal(journal.decision(environment, now).action, 'none');
  journal.recordClient(iphone);
  journal.recordClient({ ...iphone, releaseId: 'ios-old' });
  journal.recordClient(iphone); // Idempotent reconnect.
  assert.equal(journal.read().clients.length, 2);
  assert.equal(journal.allowNewWork({ ...iphone, releaseId: 'ios-old' }), false);
  assert.equal(journal.allowNewWork(ipad), true);
  assert.equal(journal.allowNewWork(iphone), false);
  journal.close();
  const resumed = new UpdateJournal(directory, bootstrap);
  try {
    const decision = resumed.decision(environment, now);
    assert.equal(decision.target?.version, '0.10.0');
    resumed.recordStaged(decision.target!, environment, now);
    resumed.beginActivation(environment, now);
    assert.equal(resumed.allowNewWork(ipad), false);
    resumed.selectCandidate();
    resumed.commitHealthy('0.10.0');
    assert.equal(resumed.allowNewWork(ipad), true);
    assert.equal(resumed.allowNewWork(iphone), true);
  } finally { resumed.close(); }
}));

test('upgrading one device replaces its obsolete constraint but keeps the sleeping iPad', () => fixture((journal) => {
  journal.recordClient({ ...iphone, releaseId: 'ios-old' });
  journal.recordClient(ipad);
  assert.equal(journal.recordClient(iphone), true);
  assert.deepEqual(journal.read().clients, [iphone, ipad]);
  assert.equal(journal.recordClient({ ...iphone, releaseId: 'ios-old' }), false);
  assert.equal(journal.recordClient(iphone), false);
  assert.deepEqual(journal.read().clients, [iphone, ipad]);
  const android = { ...catalog.clients[1]!, id: 'android-new', platform: 'android' as const };
  journal.acceptManifest(signed({ ...catalog, sequence: 2, clients: [...catalog.clients, android] }), keys, now);
  assert.throws(() => journal.recordClient({ ...iphone, releaseId: android.id }), /platform cannot change/);
  assert.deepEqual(journal.read().clients, [iphone, ipad]);
}));

test('restart compacts legacy observations to the highest generation without losing another device', () => fixture((journal, directory) => {
  // Seed the previous journal format, which retained every observed build.
  const state = journal.read();
  journal.close();
  const db = new DatabaseSync(join(directory, 'updates.sqlite'));
  db.prepare('UPDATE journal SET value=? WHERE id=1').run(JSON.stringify({ ...state,
    clients: [{ ...iphone, releaseId: 'ios-old' }, ipad, iphone] }));
  db.close();
  const resumed = new UpdateJournal(directory, bootstrap);
  try {
    assert.deepEqual(resumed.read().clients, [iphone, ipad]);
    assert.equal(resumed.decision(environment, now).target?.version, '0.10.0');
  } finally { resumed.close(); }
}));

test('only known releases can enroll; explicit removal is needed to forget a device', () => fixture((journal) => {
  assert.throws(() => journal.recordClient({ deviceId: 'x', releaseId: 'unknown' }), /Unknown mobile/);
  assert.equal(journal.allowNewWork(ipad), false);
  journal.recordClient(ipad);
  journal.recordClient(iphone);
  journal.forgetClient('iphone');
  assert.equal(journal.decision(environment, now).action, 'none');
  assert.equal(journal.allowNewWork(iphone), false);
}));

test('signed metadata cannot rewrite published compatibility or silently forget an enrolled device', () => fixture((journal) => {
  journal.recordClient(ipad);
  for (const value of [
    { ...catalog, sequence: 2, clients: catalog.clients.slice(1) },
    { ...catalog, sequence: 2, clients: [{ ...catalog.clients[0]!, recommendedDaemon: '0.10.0' }, catalog.clients[1]!] },
    { ...catalog, sequence: 2, daemons: [catalog.daemons[0]!, { ...catalog.daemons[1]!, features: [] }] },
    { schema: 1, channel: 'stable', sequence: 2, issuedAt: catalog.issuedAt, expiresAt: catalog.expiresAt, minimumVersion: '0.9.5',
      withdrawnVersions: [], release: catalog.daemons[1]!.artifact, rollout: catalog.rollout },
  ]) assert.throws(() => journal.acceptManifest(signed(value), keys, now));
  assert.equal(journal.read().checkpoint?.sequence, 1);
  journal.acceptManifest(signed({ ...catalog, sequence: 2, clients: [{ ...catalog.clients[0]!, supported: false }, catalog.clients[1]!] }), keys, now);
  assert.equal(journal.allowNewWork(ipad), false);
}));

test('a newly enrolled incompatible iPad invalidates a staged candidate before activation', () => {
  const conflicting = { ...catalog, daemons: [catalog.daemons[0]!, daemon('0.10.0', [2])] };
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-update-conflict-'));
  const journal = new UpdateJournal(directory, bootstrap);
  try {
    journal.acceptManifest(signed(conflicting), keys, now);
    journal.recordClient(iphone);
    journal.recordStaged(conflicting.daemons[1]!.artifact, environment, now);
    journal.recordClient(ipad);
    assert.equal(journal.decision(environment, now).reason, 'compatibility_conflict');
    assert.throws(() => journal.beginActivation(environment, now), /no longer eligible/);
    assert.equal(journal.read().current.version, '0.9.5');
  } finally { journal.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('withdrawal during startup prevents activation commit and rollback preserves per-device restrictions', () => fixture((journal) => {
  journal.recordClient(ipad);
  journal.recordClient(iphone);
  journal.recordStaged(catalog.daemons[1]!.artifact, environment, now);
  journal.beginActivation(environment, now);
  journal.selectCandidate();
  journal.acceptManifest(signed({ ...catalog, sequence: 2, withdrawnVersions: ['0.10.0'], distributionPaused: true }), keys, now);
  assert.throws(() => journal.commitHealthy('0.10.0'), /compatibility/);
  journal.beginRollback();
  journal.selectPrevious();
  journal.completeRollback('0.9.5');
  assert.equal(journal.allowNewWork(ipad), true);
  assert.equal(journal.allowNewWork(iphone), false);
  assert.equal(journal.decision(environment, now).reason, 'distribution_paused');
}));
