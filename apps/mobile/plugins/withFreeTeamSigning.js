const { withEntitlementsPlist } = require('@expo/config-plugins');

/**
 * TEMPORARY — free Apple personal teams cannot sign Push Notifications
 * (aps-environment) or App Groups. This plugin runs last and strips both
 * entitlements so a development build can be signed and run on a device
 * before the paid Apple Developer membership is active.
 *
 * Remove this plugin from app.config.ts once signing with a paid team.
 */
const withFreeTeamSigning = (config) => {
  return withEntitlementsPlist(config, (config) => {
    delete config.modResults['aps-environment'];
    delete config.modResults['com.apple.security.application-groups'];
    return config;
  });
};

module.exports = withFreeTeamSigning;
