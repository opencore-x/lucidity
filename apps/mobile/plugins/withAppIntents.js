const { withInfoPlist, withXcodeProject, IOSConfig } = require('@expo/config-plugins');
const path = require('path');
const fs = require('fs');

/**
 * Expo config plugin to add App Intents support for Quick Capture
 */
const withAppIntents = (config) => {
  const apiURL = String(config.extra?.apiUrl || '').replace(/\/$/, '');
  const url = new URL(apiURL);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(config.extra?.APP_ENV === 'development' && url.protocol === 'http:'))
  ) {
    throw new Error('App Intents require a valid API URL (HTTPS in production).');
  }
  // Add API URL to Info.plist
  config = withInfoPlist(config, (config) => {
    config.modResults.QuickCaptureAPIURL = apiURL;
    return config;
  });

  // Add Swift file to Xcode project
  config = withXcodeProject(config, (config) => {
    const name =
      config.modRequest.projectName ||
      IOSConfig.XcodeUtils.getProjectName(config.modRequest.projectRoot);
    const filename = 'QuickCaptureIntent.swift';
    const folder = path.join(config.modRequest.platformProjectRoot, name);
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(
      require.resolve('../modules/quick-capture/native/QuickCaptureIntent.swift'),
      path.join(folder, filename)
    );
    IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
      filepath: `${name}/${filename}`,
      groupName: name,
      project: config.modResults,
    });

    return config;
  });

  return config;
};

module.exports = withAppIntents;
