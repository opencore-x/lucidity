import test from 'node:test';
import assert from 'node:assert/strict';
import { DaemonReleaseManifestSchema, compareDaemonVersions, decideDaemonUpdate, type DaemonInstallation } from './daemonUpdates.js';

const manifest = DaemonReleaseManifestSchema.parse({
  schema: 1, channel: 'stable', sequence: 1,
  issuedAt: '2026-10-27T00:00:00.000Z', expiresAt: '2026-11-03T00:00:00.000Z',
  minimumVersion: '0.9.5', withdrawnVersions: [],
  release: { version: '0.10.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.10.0.tgz',
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100,
    platforms: ['darwin-arm64', 'win32-x64', 'linux-x64'], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 },
  rollout: { percent: 10, salt: 'first' },
});
const installed: DaemonInstallation = { version: '0.9.5', channel: 'stable', managed: true, platform: 'darwin-arm64',
  nodeVersion: '22.17.0', stateEpoch: 1, updateProtocol: 1, rolloutBucket: 50, failedVersions: [] };

test('numeric versions and strict public archive identity', () => {
  assert.equal(compareDaemonVersions('0.10.0', '0.9.99'), 1);
  assert.throws(() => compareDaemonVersions('01.2.3', '1.2.3'));
  assert.throws(() => compareDaemonVersions('1.2.3;exit', '1.2.3'));
  assert.equal(DaemonReleaseManifestSchema.safeParse({ ...manifest, release: { ...manifest.release, archiveUrl: 'https://example.com/x.tgz' } }).success, false);
  assert.equal(DaemonReleaseManifestSchema.safeParse({ ...manifest, minimumVersion: '0.11.0' }).success, false);
  assert.equal(DaemonReleaseManifestSchema.safeParse({ ...manifest, withdrawnVersions: ['0.10.0'] }).success, false);
  assert.equal(DaemonReleaseManifestSchema.safeParse({ ...manifest, expiresAt: '2026-12-31T00:00:00.000Z' }).success, false);
});

test('a supported unchanged client does not follow latest; requested upgrades respect rollout', () => {
  assert.equal(decideDaemonUpdate(manifest, installed).reason, 'no_client_requirement');
  assert.equal(decideDaemonUpdate(manifest, installed, true).reason, 'rollout');
  assert.deepEqual(decideDaemonUpdate(manifest, { ...installed, rolloutBucket: 0 }, true),
    { action: 'stage', reason: 'update', required: false, allowNewWork: true });
});

test('mandatory feature/API minimum and withdrawal override rollout', () => {
  for (const policy of [{ ...manifest, minimumVersion: '0.10.0' }, { ...manifest, withdrawnVersions: ['0.9.5'] }]) {
    assert.deepEqual(decideDaemonUpdate(policy, installed), { action: 'stage', reason: 'update', required: true, allowNewWork: false });
    assert.equal(decideDaemonUpdate({ ...policy, release: null }, installed).action, 'blocked');
    assert.equal(decideDaemonUpdate({ ...policy, release: null }, installed).allowNewWork, false);
  }
});

test('failed releases, unsupported runtime and state migrations never install automatically', () => {
  const required = { ...manifest, minimumVersion: '0.10.0' };
  for (const [patch, reason] of [
    [{ failedVersions: ['0.10.0'] }, 'failed_release'], [{ nodeVersion: '20.0.0' }, 'runtime'],
    [{ updateProtocol: 2 }, 'runtime'], [{ stateEpoch: 2 }, 'state_migration'], [{ platform: 'freebsd-x64' }, 'platform'],
  ] as const) {
    const decision = decideDaemonUpdate(required, { ...installed, ...patch });
    assert.equal(decision.reason, reason);
    assert.equal(decision.action, 'blocked');
    assert.equal(decision.allowNewWork, false);
  }
});

test('development checkouts stay unmanaged and newer versions never downgrade', () => {
  assert.equal(decideDaemonUpdate(manifest, { ...installed, managed: false }).action, 'unmanaged');
  assert.equal(decideDaemonUpdate(manifest, { ...installed, version: '1.0.0' }, true).reason, 'downgrade');
  assert.equal(decideDaemonUpdate(manifest, { ...installed, version: '0.10.0' }, true).reason, 'current');
  assert.throws(() => decideDaemonUpdate(manifest, { ...installed, channel: 'beta' }));
  assert.throws(() => decideDaemonUpdate(manifest, { ...installed, rolloutBucket: NaN }));
});


test('complete runtime archives bind each platform to a signed direct download', () => {
  const archive = { archiveUrl: 'https://updates.example.com/daemon/darwin-arm64.tgz',
    integrity: manifest.release!.integrity, bytes: 700 * 1024 * 1024 };
  const release = { ...manifest.release!, platforms: ['darwin-arm64'], runtimeArchives: { 'darwin-arm64': archive } };
  const parse = (patch: object) => DaemonReleaseManifestSchema.safeParse({ ...manifest, release: { ...release, ...patch } }).success;
  assert.equal(parse({}), true);
  assert.equal(parse({ runtimeArchives: {} }), false);
  assert.equal(parse({ platforms: ['darwin-arm64', 'win32-x64'] }), false);
  assert.equal(parse({ platforms: ['darwin-arm64', 'darwin-arm64'] }), false);
  assert.equal(parse({ runtimeArchives: { ...release.runtimeArchives, 'linux-x64': archive } }), false);
  for (const url of ['http://updates.example.com/x.tgz', 'https://user:secret@updates.example.com/x.tgz',
    'https://updates.example.com/x.tgz?token=secret', 'https://updates.example.com/x.tgz#fragment',
    manifest.release!.archiveUrl, 'file:///tmp/x.tgz'])
    assert.equal(parse({ runtimeArchives: { 'darwin-arm64': { ...archive, archiveUrl: url } } }), false);
  for (const patch of [{ bytes: 0 }, { bytes: 1024 ** 3 + 1 }, { integrity: 'unchecked' }])
    assert.equal(parse({ runtimeArchives: { 'darwin-arm64': { ...archive, ...patch } } }), false);
});
