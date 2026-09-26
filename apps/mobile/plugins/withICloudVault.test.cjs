const assert = require('node:assert/strict');
const test = require('node:test');
const withICloudVault = require('./withICloudVault');

async function apply(name, values, props) {
  const config = withICloudVault({ name: 'Lucidity', slug: 'lucidity' }, props);
  const result = await config.mods.ios[name]({
    ...config,
    modResults: values,
    modRequest: { platform: 'ios', modName: name, introspect: true },
  });
  return result.modResults;
}

test('iCloud signing retains App Groups, push and other container capabilities', async () => {
  const original = {
    'aps-environment': 'development',
    'com.apple.security.application-groups': ['group.com.lucidity.app'],
    'com.apple.developer.icloud-container-identifiers': ['iCloud.other'],
    'com.apple.developer.icloud-services': ['CloudKit'],
  };
  const result = await apply('entitlements', original);
  assert.deepEqual(result['com.apple.security.application-groups'], ['group.com.lucidity.app']);
  assert.equal(result['aps-environment'], 'development');
  assert.deepEqual(result['com.apple.developer.icloud-container-identifiers'], [
    'iCloud.other',
    'iCloud.my.lucidity',
  ]);
  assert.deepEqual(result['com.apple.developer.icloud-services'], ['CloudKit', 'CloudDocuments']);
  assert.deepEqual(await apply('entitlements', structuredClone(result)), result);
});

test('Files visibility is public document scope without replacing other containers', async () => {
  const result = await apply('infoPlist', {
    NSUbiquitousContainers: { 'iCloud.other': { NSUbiquitousContainerName: 'Other' } },
  });
  assert.equal(result.NSUbiquitousContainers['iCloud.other'].NSUbiquitousContainerName, 'Other');
  assert.deepEqual(result.NSUbiquitousContainers['iCloud.my.lucidity'], {
    NSUbiquitousContainerIsDocumentScopePublic: true,
    NSUbiquitousContainerName: 'Lucidity',
    NSUbiquitousContainerSupportedFolderLevels: 'Any',
  });
});

test("the dev app's own container, named for the Files app and the native module", async () => {
  const props = { container: 'iCloud.my.lucidity.dev', name: 'Lucidity Dev' };
  // A project last prebuilt for the release app still names its container.
  const entitlements = await apply(
    'entitlements',
    { 'com.apple.developer.icloud-container-identifiers': ['iCloud.other', 'iCloud.my.lucidity'] },
    props
  );
  assert.deepEqual(entitlements['com.apple.developer.icloud-container-identifiers'], ['iCloud.other', 'iCloud.my.lucidity.dev']);
  const plist = await apply('infoPlist', { NSUbiquitousContainers: { 'iCloud.my.lucidity': {} } }, props);
  assert.deepEqual(Object.keys(plist.NSUbiquitousContainers), ['iCloud.my.lucidity.dev']);
  assert.equal(plist.NSUbiquitousContainers['iCloud.my.lucidity.dev'].NSUbiquitousContainerName, 'Lucidity Dev');
  assert.equal(plist.LucidityICloudContainer, 'iCloud.my.lucidity.dev');
  assert.equal((await apply('infoPlist', {})).LucidityICloudContainer, 'iCloud.my.lucidity');
});
