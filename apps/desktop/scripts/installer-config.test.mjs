import test from 'node:test';
import assert from 'node:assert/strict';
import { installerConfig, updateMetadataName, RELEASE_DOWNLOADS } from './installer-config.mjs';
const base = { desktop: '/desktop', application: '/stage', output: '/output', electronVersion: '42.5.0', platform: 'win32', arch: 'x64' };
test('unsigned acceptance is explicit; signed distribution uses the fixed public feed', () => {
  assert.throws(() => installerConfig(base), /PUBLISHER/);
  const config = installerConfig({ ...base, publisher: 'OpenCore' });
  assert.equal(config.forceCodeSigning, true);
  assert.equal(config.win.verifyUpdateCodeSignature, true);
  assert.equal(config.publish[0].url, RELEASE_DOWNLOADS);
  assert.equal(config.asar, true);
  assert.equal(config.nsis.perMachine, false);
  assert.equal(config.nsis.deleteAppDataOnUninstall, false);
  assert.equal(installerConfig({ ...base, unsignedTest: true }).forceCodeSigning, false);
  assert.throws(() => installerConfig({ ...base, publisher: 'OpenCore', feed: 'https://other.example/' }), /release repository/);
  for (const feed of ['http://localhost/', 'https://user:pass@example.com/', 'https://example.com/?token=secret'])
    assert.throws(() => installerConfig({ ...base, unsignedTest: true, feed }), /HTTPS/);
});
test('Mac distribution includes the updater ZIP and requires notarization; platform metadata cannot collide', () => {
  const config = installerConfig({ ...base, platform: 'darwin', arch: 'arm64' });
  assert.deepEqual(config.mac.target, ['dmg', 'zip']);
  assert.equal(config.mac.notarize, true);
  assert.equal(config.forceCodeSigning, true);
  const names = ['darwin', 'win32'].flatMap(platform => ['arm64', 'x64'].map(arch => updateMetadataName(platform, arch)));
  assert.equal(new Set(names).size, 4);
});
