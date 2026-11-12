import test from 'node:test';
import assert from 'node:assert/strict';
import { installerConfig, updateMetadataName, RELEASE_DOWNLOADS, requireNotarizationCredentials } from './installer-config.mjs';
import { verifyInstallerArchive } from './installer-archive.mjs';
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
test('bundled installers bypass ancestor dependency collection and reject leaked files before signing', async () => {
  const config = installerConfig({ ...base, unsignedTest: true });
  assert.equal(config.npmRebuild, true);
  assert.equal(await config.beforeBuild(), false);
  const valid = () => ({ files: {
    'package.json': {}, 'build.json': {}, LICENSE: {}, dist: { files: { 'index.html': {} } },
    'dist-main': { files: { 'main.cjs': {}, 'preload.cjs': {} } },
  } });
  assert.equal(verifyInstallerArchive(valid()), 6);
  const unlicensed = valid();
  delete unlicensed.files.LICENSE;
  assert.throws(() => verifyInstallerArchive(unlicensed), /Missing installer entry: LICENSE/);
  for (const leak of ['node_modules', 'src', '.env', 'main.cjs.map', 'main.ts']) {
    const header = valid();
    header.files.dist.files[leak] = {};
    assert.throws(() => verifyInstallerArchive(header), /Unbundled/);
  }
  const header = valid();
  header.files.node_modules = { files: { 'private-source.ts': {} } };
  assert.throws(() => verifyInstallerArchive(header), /Unexpected/);
  delete header.files.node_modules;
  delete header.files['dist-main'];
  assert.throws(() => verifyInstallerArchive(header), /Missing/);
});
test('Mac distribution includes the updater ZIP and requires notarization; platform metadata cannot collide', () => {
  const config = installerConfig({ ...base, platform: 'darwin', arch: 'arm64' });
  assert.deepEqual(config.mac.target, ['dmg', 'zip']);
  assert.equal(config.mac.notarize, true);
  assert.equal(config.forceCodeSigning, true);
  const names = ['darwin', 'win32'].flatMap(platform => ['arm64', 'x64'].map(arch => updateMetadataName(platform, arch)));
  assert.equal(new Set(names).size, 4);
});

test('Mac distribution fails before building when notarization would be skipped or shadowed by incomplete credentials', () => {
  assert.throws(() => requireNotarizationCredentials({}), /requires notarization/);
  assert.doesNotThrow(() => requireNotarizationCredentials({ APPLE_KEYCHAIN_PROFILE: 'desktop-notary' }));
  assert.doesNotThrow(() => requireNotarizationCredentials({ APPLE_API_KEY: '/private/key.p8', APPLE_API_KEY_ID: 'key', APPLE_API_ISSUER: 'issuer' }));
  assert.doesNotThrow(() => requireNotarizationCredentials({ APPLE_ID: 'owner@example.com', APPLE_APP_SPECIFIC_PASSWORD: 'fixture', APPLE_TEAM_ID: 'team' }));
  assert.throws(() => requireNotarizationCredentials({ APPLE_ID: 'owner@example.com', APPLE_KEYCHAIN_PROFILE: 'desktop-notary' }), /APPLE_ID/);
  assert.throws(() => requireNotarizationCredentials({ APPLE_API_KEY: '/private/key.p8', APPLE_KEYCHAIN_PROFILE: 'desktop-notary' }), /APPLE_API_KEY/);
  assert.throws(() => requireNotarizationCredentials({ APPLE_KEYCHAIN_PROFILE: ' ' }), /requires notarization/);
});
