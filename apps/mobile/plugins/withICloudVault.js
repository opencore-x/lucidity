const { withEntitlementsPlist, withInfoPlist } = require('@expo/config-plugins');

/**
 * Declares the iCloud Documents container (`iCloud.my.lucidity`, or the dev app's own
 * `iCloud.my.lucidity.dev`, passed as `container`) so the markdown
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
const DEFAULT_CONTAINER = 'iCloud.my.lucidity';
const DEFAULT_NAME = 'Lucidity';

// The release and dev apps share one ios/ project, so a prebuild for one variant finds the other's
// container still in the entitlements. Keeping it would entitle the dev app to the real notes.
const isOtherLucidityContainer = (id, container) =>
  id !== container && (id === DEFAULT_CONTAINER || id.startsWith(`${DEFAULT_CONTAINER}.`));

const withICloudEntitlements = (config, container) =>
  withEntitlementsPlist(config, (config) => {
    const entitlements = config.modResults;
    for (const key of [
      'com.apple.developer.icloud-container-identifiers',
      'com.apple.developer.ubiquity-container-identifiers',
    ]) {
      const others = (entitlements[key] || []).filter((id) => !isOtherLucidityContainer(id, container));
      entitlements[key] = [...new Set([...others, container])];
    }
    entitlements['com.apple.developer.icloud-services'] = [
      ...new Set([
        ...(entitlements['com.apple.developer.icloud-services'] || []),
        'CloudDocuments',
      ]),
    ];
    return config;
  });

const withICloudContainerVisibleInFiles = (config, container, name) =>
  withInfoPlist(config, (config) => {
    const existing = Object.entries(config.modResults.NSUbiquitousContainers || {}).filter(
      ([id]) => !isOtherLucidityContainer(id, container)
    );
    config.modResults.NSUbiquitousContainers = {
      ...Object.fromEntries(existing),
      [container]: {
        NSUbiquitousContainerIsDocumentScopePublic: true,
        NSUbiquitousContainerName: name,
        NSUbiquitousContainerSupportedFolderLevels: 'Any',
      },
    };
    // ICloudVaultModule reads the container from here, so the native code follows the variant.
    config.modResults.LucidityICloudContainer = container;
    return config;
  });

const withICloudVault = (config, { container = DEFAULT_CONTAINER, name = DEFAULT_NAME } = {}) =>
  withICloudContainerVisibleInFiles(withICloudEntitlements(config, container), container, name);

module.exports = withICloudVault;
