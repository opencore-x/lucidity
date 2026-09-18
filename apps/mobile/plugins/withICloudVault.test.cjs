const assert = require('node:assert/strict');
const test = require('node:test');
const withICloudVault = require('./withICloudVault');

async function apply(name, values) {
  const config = withICloudVault({ name: 'Lucidity', slug: 'lucidity' });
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
