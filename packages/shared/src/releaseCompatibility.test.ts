import test from 'node:test';
import assert from 'node:assert/strict';
import { ReleaseCatalogSchema, negotiateComputerProtocol, selectDaemonRelease, type ReleaseCatalog, type CompatibleDaemon } from './releaseCompatibility.js';
import type { DaemonInstallation } from './daemonUpdates.js';

function daemon(version: string, protocols: number[]): CompatibleDaemon {
  return { artifact: { version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: ['darwin-arm64'],
    nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 }, clientProtocols: protocols, serverProtocols: [1], features: ['ask'] };
}
const catalog: ReleaseCatalog = {
  schema: 2, channel: 'stable', sequence: 1, issuedAt: '2026-10-28T00:00:00.000Z', expiresAt: '2026-11-04T00:00:00.000Z',
  minimumVersion: '0.9.5', withdrawnVersions: [], distributionPaused: false, serverProtocols: [1], rollout: { percent: 100, salt: 'first' },
  daemons: [daemon('0.9.5', [1]), daemon('0.10.0', [1, 2]), daemon('0.11.0', [1, 2, 3])],
  clients: [
    { id: 'ios-old-1', generation: 1, platform: 'ios', appVersion: '1.0.0', protocols: [1], minimumDaemon: '0.9.5', recommendedDaemon: '0.9.5', supported: true },
    { id: 'ios-new-2', generation: 2, platform: 'ios', appVersion: '1.1.0', protocols: [2], minimumDaemon: '0.10.0', recommendedDaemon: '0.10.0', supported: true },
  ],
};
const installed: DaemonInstallation = { version: '0.9.5', managed: true, channel: 'stable', platform: 'darwin-arm64',
  nodeVersion: '22.17.0', stateEpoch: 1, updateProtocol: 1, rolloutBucket: 50, failedVersions: [] };
const ipad = { deviceId: 'ipad', releaseId: 'ios-old-1' };
const iphone = { deviceId: 'iphone', releaseId: 'ios-new-2' };

test('old app stays on a supported daemon even when newer artifacts exist', () => {
  assert.equal(selectDaemonRelease(catalog, installed, [ipad]).action, 'none');
  assert.equal(selectDaemonRelease(catalog, installed, []).reason, 'no_client_requirement');
  assert.equal(selectDaemonRelease(catalog, installed, [ipad]).devices[0]?.protocol, 1);
});

test('new iPhone selects its tested daemon while preserving older iPad support', () => {
  const decision = selectDaemonRelease(catalog, installed, [iphone, ipad]);
  assert.equal(decision.action, 'stage');
  assert.equal(decision.target?.version, '0.10.0');
  assert.equal(decision.required, true);
  assert.equal(decision.allowNewWork, true); // The old iPad can still work before activation.
  assert.deepEqual(decision.devices.map((device) => device.state), ['update_computer', 'ready']);
  const after = selectDaemonRelease(catalog, { ...installed, version: '0.10.0' }, [iphone, ipad]);
  assert.equal(after.action, 'none');
  assert.deepEqual(after.devices.map((device) => device.protocol), [2, 1]);
  assert.equal(selectDaemonRelease(catalog, { ...installed, version: '0.11.0' }, [ipad]).action, 'none');
});

test('no candidate may silently drop an enrolled supported device', () => {
  const conflicting = { ...catalog, daemons: [daemon('0.9.5', [1]), daemon('0.10.0', [2])] };
  assert.equal(selectDaemonRelease(conflicting, installed, [iphone, ipad]).reason, 'compatibility_conflict');
  const retired = { ...conflicting, clients: conflicting.clients.map((client) => client.id === ipad.releaseId ? { ...client, supported: false } : client) };
  const decision = selectDaemonRelease(retired, installed, [iphone, ipad]);
  assert.equal(decision.action, 'stage');
  assert.equal(decision.devices[1]?.state, 'update_app');
});

test('server minimum, withdrawn release and server protocol retirement update without a phone', () => {
  for (const policy of [{ ...catalog, minimumVersion: '0.10.0' }, { ...catalog, withdrawnVersions: ['0.9.5'] },
    { ...catalog, daemons: [{ ...catalog.daemons[0]!, serverProtocols: [9] }, ...catalog.daemons.slice(1)] }]) {
    const decision = selectDaemonRelease(policy, { ...installed, rolloutBucket: 99 }, []);
    assert.equal(decision.action, 'stage');
    assert.equal(decision.allowNewWork, false);
    assert.equal(decision.target?.version, '0.10.0');
  }
});

test('required client upgrades override cohort gating but cannot override a distribution pause', () => {
  const pausedCohort = { ...catalog, rollout: { percent: 0, salt: 'first' } };
  assert.equal(selectDaemonRelease(pausedCohort, installed, [iphone]).action, 'stage');
  const optional = { ...pausedCohort, clients: [{ ...catalog.clients[0]!, recommendedDaemon: '0.10.0' }] };
  assert.equal(selectDaemonRelease(optional, installed, [ipad]).reason, 'rollout');
  assert.equal(selectDaemonRelease({ ...catalog, distributionPaused: true }, installed, [iphone]).reason, 'distribution_paused');
});

test('unknown releases are not guessed and state/runtime failures cannot be bypassed', () => {
  assert.equal(selectDaemonRelease(catalog, installed, [{ ...iphone, releaseId: 'unknown' }]).reason, 'unknown_client');
  assert.equal(selectDaemonRelease(catalog, { ...installed, version: '2.0.0' }, [iphone]).reason, 'unknown_daemon');
  assert.equal(selectDaemonRelease(catalog, { ...installed, stateEpoch: 2 }, [iphone]).reason, 'state_migration');
  assert.equal(selectDaemonRelease(catalog, { ...installed, failedVersions: ['0.10.0', '0.11.0'] }, [iphone]).reason, 'failed_release');
  assert.equal(selectDaemonRelease(catalog, { ...installed, managed: false }, [iphone]).action, 'unmanaged');
  assert.throws(() => selectDaemonRelease(catalog, { ...installed, channel: 'beta' }, []));
});

test('catalog validation catches conflicting declarations and impossible recommendations', () => {
  assert.equal(ReleaseCatalogSchema.safeParse(catalog).success, true);
  for (const invalid of [
    { ...catalog, clients: [...catalog.clients, catalog.clients[0]] },
    { ...catalog, daemons: [...catalog.daemons, catalog.daemons[0]] },
    { ...catalog, clients: [{ ...catalog.clients[0], recommendedDaemon: '9.0.0' }] },
    { ...catalog, clients: [{ ...catalog.clients[0], protocols: [99] }] },
    { ...catalog, clients: [{ ...catalog.clients[0], minimumDaemon: '9.0.0' }] },
  ]) assert.equal(ReleaseCatalogSchema.safeParse(invalid).success, false);
  assert.equal(negotiateComputerProtocol([1, 2], [2, 3]), 2);
  assert.equal(negotiateComputerProtocol([1], [2]), null);
});


test('desktop releases use catalog compatibility without changing older mobile declarations', () => {
  const next = ReleaseCatalogSchema.parse({ ...catalog, clients: [...catalog.clients,
    { ...catalog.clients[0], id: 'macos-build-1', platform: 'macos' },
    { ...catalog.clients[1], id: 'windows-build-2', platform: 'windows' },
  ] });
  const decision = selectDaemonRelease(next, installed, [ipad,
    { deviceId: 'mac', releaseId: 'macos-build-1' }, { deviceId: 'pc', releaseId: 'windows-build-2' }]);
  assert.equal(decision.target?.version, '0.10.0');
  assert.deepEqual(decision.devices.map((device) => device.state), ['ready', 'ready', 'update_computer']);
  assert.equal(selectDaemonRelease(next, installed, [{ deviceId: 'pc', releaseId: 'unpublished-build' }]).reason, 'unknown_client');
});

test('capability recovery selects the lowest compatible published release without bypassing gates', () => {
  const features = ['shell-commands', 'shell-receipts'];
  const expanded = ['ask', ...Array.from({ length: 256 }, (_, i) => `future-${i}`), ...features];
  const capable = ReleaseCatalogSchema.parse({ ...catalog,
    daemons: catalog.daemons.map((entry, i) => i ? { ...entry, features: expanded } : entry) });
  assert.deepEqual(capable.daemons[1]?.features, expanded);
  const choose = (policy = capable, machine = installed) => selectDaemonRelease(policy, machine, [ipad], features);
  assert.equal(choose().target?.version, '0.10.0');
  assert.equal(choose(capable, { ...installed, version: '0.10.0' }).action, 'none');
  assert.equal(selectDaemonRelease(catalog, installed, [ipad], features).reason, 'missing_capability');
  assert.equal(choose({ ...capable, distributionPaused: true }).reason, 'distribution_paused');
  assert.equal(choose({ ...capable, rollout: { percent: 0, salt: 'first' } }).reason, 'rollout');
  assert.equal(choose({ ...capable, withdrawnVersions: ['0.10.0'] }).target?.version, '0.11.0');
  assert.equal(choose(capable, { ...installed, failedVersions: ['0.10.0', '0.11.0'] }).reason, 'failed_release');
  assert.equal(choose(capable, { ...installed, platform: 'win32-x64' }).action, 'blocked');
  const incompatible = { ...capable, daemons: capable.daemons.map((entry, i) => i ? { ...entry, clientProtocols: [9] } : entry) };
  assert.equal(choose(incompatible).target, null);
});
