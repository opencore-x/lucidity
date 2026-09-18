const { withEntitlementsPlist, withInfoPlist } = require('@expo/config-plugins');

/**
 * Declares the iCloud Documents container `iCloud.my.lucidity` so the markdown
 * vault syncs via iCloud and appears as a "Lucidity" folder in the Files app on
 * both Mac and iPhone. Adds the iCloud entitlements + the NSUbiquitousContainers
 * Info.plist key (document scope public, nested folders allowed).
 *
 * Enable in validation builds with LUCIDITY_ICLOUD_VAULT=1. Registration,
 * provisioning and device acceptance are tracked in docs/personal-vault-implementation.md.
 *
 * If the entitlement is rejected at signing, the provisioning profile's iCloud
 * environment may need `com.apple.developer.icloud-container-environment`
 * ('Development' | 'Production') — add it to the entitlements below. EAS/managed
 * prebuild usually derives it from the profile, so it's left unset here.
 */
const ICLOUD_CONTAINER = 'iCloud.my.lucidity';
const CONTAINER_DISPLAY_NAME = 'Lucidity';

const withICloudEntitlements = (config) =>
  withEntitlementsPlist(config, (config) => {
    const entitlements = config.modResults;
    for (const key of [
      'com.apple.developer.icloud-container-identifiers',
      'com.apple.developer.ubiquity-container-identifiers',
    ]) {
      entitlements[key] = [...new Set([...(entitlements[key] || []), ICLOUD_CONTAINER])];
    }
    entitlements['com.apple.developer.icloud-services'] = [
      ...new Set([
        ...(entitlements['com.apple.developer.icloud-services'] || []),
        'CloudDocuments',
      ]),
    ];
    return config;
  });

const withICloudContainerVisibleInFiles = (config) =>
  withInfoPlist(config, (config) => {
    config.modResults.NSUbiquitousContainers = {
      ...(config.modResults.NSUbiquitousContainers || {}),
      [ICLOUD_CONTAINER]: {
        NSUbiquitousContainerIsDocumentScopePublic: true,
        NSUbiquitousContainerName: CONTAINER_DISPLAY_NAME,
        NSUbiquitousContainerSupportedFolderLevels: 'Any',
      },
    };
    return config;
  });

const withICloudVault = (config) =>
  withICloudContainerVisibleInFiles(withICloudEntitlements(config));

module.exports = withICloudVault;
