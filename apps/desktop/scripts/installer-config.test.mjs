import test from 'node:test';
import assert from 'node:assert/strict';
import { installerConfig, updateMetadataName, RELEASE_DOWNLOADS, WINDOWS_TESTER_DOWNLOADS, requireNotarizationCredentials } from './installer-config.mjs';
import { verifyInstallerArchive, verifyInstallerContents } from './installer-archive.mjs';
import { mainBuildOptions } from './main-build-options.mjs';
import { DESKTOP_LINK_SCHEME, GITHUB_CONNECT_REDIRECT } from '@lucidity/shared';
const base = { desktop: '/desktop', application: '/stage', output: '/output', electronVersion: '42.5.0', platform: 'win32', arch: 'x64' };
test('unsigned acceptance is explicit; signed distribution uses the fixed public feed', () => {
  assert.throws(() => installerConfig(base), /PUBLISHER/);
  const config = installerConfig({ ...base, publisher: 'OpenCore' });
  assert.equal(config.forceCodeSigning, true);
  assert.equal(config.win.verifyUpdateCodeSignature, true);
  assert.equal(config.publish[0].url, RELEASE_DOWNLOADS);
  assert.equal(config.asar, true);
  assert.deepEqual(config.protocols, [{ name: 'Lucidity Build', schemes: [
    DESKTOP_LINK_SCHEME, new URL(GITHUB_CONNECT_REDIRECT).protocol.slice(0, -1),
  ] }]);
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
  assert.equal(config.mac.executableName, 'Lucidity Build');
  assert.equal(config.mac.extendInfo.CFBundleDisplayName, 'Lucidity Build');
  assert.match(config.mac.extendInfo.NSLocalNetworkUsageDescription, /chat attachments.*paired computer/);
  assert.equal(config.productName, 'Lucidity');
  assert.equal(config.appId, 'com.opencore.lucidity.code');
  assert.equal(config.mac.signIgnore, undefined, 'packed resources need no signing exclusion');
  for (const target of ['arm64', 'x64']) {
    const [helper] = installerConfig({ ...base, platform: 'darwin', arch: target }).mac.extraResources;
    assert.equal(helper.to, 'lucidity-lan-helper');
    assert.match(helper.from.replaceAll('\\', '/'), new RegExp(`dist-native/${target}/lucidity-lan-helper$`));
  }
  assert.equal(config.win.extraResources, undefined);
  const names = ['darwin', 'win32'].flatMap(platform => ['arm64', 'x64'].map(arch => updateMetadataName(platform, arch)));
  assert.equal(new Set(names).size, 4);
});

test('main bundle pins both packed setup hashes supplied by the installer', () => {
  const manifestSha256 = 'a'.repeat(64), archiveSha256 = 'b'.repeat(64);
  const previous = process.env.LUCIDITY_DAEMON_SETUP_SEAL;
  try {
    process.env.LUCIDITY_DAEMON_SETUP_SEAL = manifestSha256 + ':' + archiveSha256;
    assert.deepEqual(JSON.parse(mainBuildOptions().define.__LUCIDITY_DAEMON_SETUP_SEAL__), { manifestSha256, archiveSha256 });
    process.env.LUCIDITY_DAEMON_SETUP_SEAL = 'invalid';
    assert.throws(() => mainBuildOptions(), /archive seal/);
  } finally {
    if (previous === undefined) delete process.env.LUCIDITY_DAEMON_SETUP_SEAL;
    else process.env.LUCIDITY_DAEMON_SETUP_SEAL = previous;
  }
});

test('installer audit rejects unexpected assets and credential content without logging secrets', async () => {
  const header = { files: {
    'package.json': {}, 'build.json': {}, LICENSE: {},
    dist: { files: { 'index.html': {}, assets: { files: { 'index-Abcd1234.js': {} } } } },
    'dist-main': { files: { 'main.cjs': {}, 'preload.cjs': {} } },
  } };
  const safe = 'const publicKey="pk_live_public";';
  assert.equal(await verifyInstallerContents(header, async () => Buffer.from(safe)), 7);
  for (const secret of [
    '-----BEGIN PRIVATE KEY-----', `ghp_${'a'.repeat(36)}`,
    `github_pat_${'a'.repeat(60)}`, `sk_live_${'a'.repeat(24)}`,
    `AKIA${'A'.repeat(16)}`, '//# sourceMappingURL=data:application/json;base64,e30=',
  ]) {
    await assert.rejects(verifyInstallerContents(header, async file => Buffer.from(file.endsWith('.js') ? secret : safe)), error => {
      assert.match(error.message, /Possible .* in installer payload: dist\/assets\/index-Abcd1234.js/);
      assert.equal(error.message.includes(secret), false);
      return true;
    });
  }
  for (const name of ['credentials.json', 'signing.p12', 'source.js', 'stale.cjs', 'a.test-Abcd1234.js']) {
    header.files.dist.files.assets.files[name] = {};
    assert.throws(() => verifyInstallerArchive(header), /Unexpected installer payload/);
    delete header.files.dist.files.assets.files[name];
  }
  header.files['dist-main'].files['deleted.cjs'] = {};
  assert.throws(() => verifyInstallerArchive(header), /Unexpected installer payload/);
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


test('Windows testers have an isolated identity and fixed feed without changing stable signing', () => {
  const tester = installerConfig({ ...base, unsignedTest: true, windowsTester: true });
  const stable = installerConfig({ ...base, publisher: 'OpenCore' });
  assert.notEqual(tester.appId, stable.appId);
  // NSIS uses shortcutName for both Desktop and Start Menu .lnk paths.
  // App IDs alone cannot prevent one channel replacing/removing the other's link.
  assert.notEqual(tester.nsis.shortcutName, stable.nsis.shortcutName);
  assert.equal(tester.productName, 'Lucidity Build (Tester)');
  assert.equal(stable.productName, 'Lucidity Build');
  assert.equal(stable.executableName, 'Lucidity Build');
  assert.equal(tester.executableName, 'Lucidity Build (Tester)');
  assert.equal(tester.nsis.shortcutName, 'Lucidity Build (Tester)');
  assert.equal(stable.nsis.shortcutName, 'Lucidity Build');
  assert.equal(tester.nsis.uninstallDisplayName, 'Lucidity Build (Tester)');
  assert.equal(stable.nsis.uninstallDisplayName, 'Lucidity Build');
  assert.equal(tester.appId, 'com.opencore.lucidity.code.tester');
  assert.equal(tester.publish[0].url, WINDOWS_TESTER_DOWNLOADS);
  assert.equal(tester.publish[0].channel, 'tester-win32-x64');
  assert.equal(tester.win.verifyUpdateCodeSignature, false);
  assert.equal(tester.artifactName, 'Lucidity-Build-${version}-windows-${arch}.${ext}');
  assert.equal(tester.artifactName, stable.artifactName);
  assert.equal(updateMetadataName('win32', 'x64', true), 'tester-win32-x64.yml');
  for (const override of [{ unsignedTest: false }, { platform: 'darwin' }, { arch: 'arm64' }, { feed: RELEASE_DOWNLOADS }])
    assert.throws(() => installerConfig({ ...base, unsignedTest: true, windowsTester: true, ...override }), /Windows testers/);
  assert.equal(stable.forceCodeSigning, true);
  assert.equal(stable.win.verifyUpdateCodeSignature, true);
  assert.equal(stable.publish[0].url, RELEASE_DOWNLOADS);
});
