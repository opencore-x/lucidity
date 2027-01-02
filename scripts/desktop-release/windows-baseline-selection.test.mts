import assert from 'node:assert/strict';
import test from 'node:test';
import { ReleaseCatalogSchema, selectDaemonRelease } from '../../packages/shared/src/releaseCompatibility.js';
import { extendBaselineCatalog } from './windows-baseline-catalog.mjs';
import { baselineReleaseId } from './windows-baseline-receipt.mjs';
import { windowsBaseline } from './windows-baseline-source.mjs';

const integrity = `sha512-${Buffer.alloc(64).toString('base64')}`;
const declaration = (version: string, platforms: string[]) => ({
  version, platforms, nodeMinimum: '22.13.0', bytes: 100, integrity, stateEpoch: 1, updateProtocol: 1,
  archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
});
const compatibility = { clientProtocols: [1], serverProtocols: [1], features: [] };
const client = (id: string, platform: string) => ({ id, platform, generation: 1, appVersion: '0.7.0', protocols: [1],
  minimumDaemon: '0.18.0', recommendedDaemon: '0.19.0', supported: true });
const previous = ReleaseCatalogSchema.parse({
  schema: 2, channel: 'internal', sequence: 12, issuedAt: '2027-01-01T00:00:00.000Z', expiresAt: '2027-01-15T00:00:00.000Z',
  minimumVersion: '0.18.0', withdrawnVersions: [], distributionPaused: false, serverProtocols: [1],
  rollout: { percent: 100, salt: 'fixture' },
  clients: [client('existing-tester', 'windows'), client('existing-mac', 'macos'), client('existing-mobile', 'ios')],
  daemons: ['0.18.0', '0.19.0'].map(version => ({
    artifact: declaration(version, ['win32-x64', 'darwin-arm64', 'darwin-x64']), ...compatibility,
  })),
});
const seal = { manifestSha256: 'a'.repeat(64), archiveSha256: 'b'.repeat(64) };
const build = {
  baseline: windowsBaseline, seal, releaseId: baselineReleaseId(seal),
  release: { ...declaration('0.19.2', ['win32-x64']), runtimeArchives: { 'win32-x64': {
    archiveUrl: 'https://downloads.lucidity.build/computer-releases/0.19.2/lucidity-0.19.2-win32-x64.tgz', integrity, bytes: 90,
  } } },
};
const next = ReleaseCatalogSchema.parse(extendBaselineCatalog(previous, build, Date.parse('2027-01-02')));
const installed = (platform: string, version = '0.18.0', failedVersions: string[] = []) => ({
  platform, version, failedVersions, channel: 'internal' as const, managed: true, nodeVersion: '22.13.0',
  stateEpoch: 1, updateProtocol: 1, rolloutBucket: 0,
});
const device = (releaseId: string) => ({ deviceId: releaseId, releaseId });

test('existing Windows, Intel, Apple Silicon and mobile-client selections keep their targets', () => {
  const scenarios = [
    { host: installed('win32-x64'), devices: [device('existing-tester')], target: '0.19.0' },
    { host: installed('win32-x64', '0.19.0'), devices: [device('existing-tester'), device('existing-mobile')], target: undefined },
    { host: installed('darwin-arm64'), devices: [device('existing-mac')], target: '0.19.0' },
    { host: installed('darwin-x64'), devices: [device('existing-mac'), device('existing-mobile')], target: '0.19.0' },
  ];
  for (const { host, devices, target } of scenarios) {
    const before = selectDaemonRelease(previous, host, devices);
    assert.equal(before.target?.version, target);
    assert.deepEqual(selectDaemonRelease(next, host, devices), before);
  }
});

test('only the new Tester recommendation selects the baseline in ordinary upgrade selection', () => {
  const decision = selectDaemonRelease(next, installed('win32-x64', '0.19.0'), [device(build.releaseId)]);
  assert.equal(decision.target?.version, '0.19.2');
  assert.deepEqual(decision.target?.platforms, ['win32-x64']);
});

test('existing Windows clients can use the baseline as a fallback after a recorded 0.19.0 failure', () => {
  const host = installed('win32-x64', '0.18.0', ['0.19.0']);
  const devices = [device('existing-tester')];
  assert.equal(selectDaemonRelease(previous, host, devices).reason, 'failed_release');
  assert.equal(selectDaemonRelease(next, host, devices).target?.version, '0.19.2');
});
