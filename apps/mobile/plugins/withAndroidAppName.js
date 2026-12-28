const { AndroidConfig, withStringsXml } = require('@expo/config-plugins');

// Expo's name also drives generated project names. Override only the launcher resource.
module.exports = function withAndroidAppName(config, displayName) {
  return withStringsXml(config, (config) => {
    config.modResults = AndroidConfig.Strings.setStringItem(
      [AndroidConfig.Resources.buildResourceItem({ name: 'app_name', value: displayName })],
      config.modResults
    );
    return config;
  });
};
