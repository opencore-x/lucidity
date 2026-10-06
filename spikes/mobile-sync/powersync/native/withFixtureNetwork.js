const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

module.exports = (config) =>
  withAndroidManifest(config, (mod) => {
    // The disposable acceptance server runs on loopback over HTTP.
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(
      mod.modResults,
    );
    application.$['android:usesCleartextTraffic'] = 'true';
    return mod;
  });
