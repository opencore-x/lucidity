const { withXcodeProject } = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');
const plist = require('@expo/plist');

const TARGET = 'LucidityWatch';

function configureWatchProject(
  project,
  { platformRoot, projectRoot, bundleIdentifier, team, version, buildNumber }
) {
  const destination = path.join(platformRoot, TARGET);
  fs.mkdirSync(destination, { recursive: true });
  const source = path.join(projectRoot, 'watch');
  const swiftFiles = [
    'Core/Capture.swift',
    'WatchCredentialStore.swift',
    'CaptureTransfers.swift',
    'CaptureModel.swift',
    'LucidityWatchApp.swift',
  ];
  for (const file of swiftFiles)
    fs.copyFileSync(path.join(source, file), path.join(destination, path.basename(file)));
  fs.writeFileSync(
    path.join(destination, 'Info.plist'),
    plist.default.build({
      CFBundleDisplayName: 'Lucidity',
      CFBundleName: '$(PRODUCT_NAME)',
      CFBundleExecutable: '$(EXECUTABLE_NAME)',
      CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
      CFBundlePackageType: 'APPL',
      CFBundleShortVersionString: version,
      CFBundleVersion: buildNumber,
      WKApplication: true,
      WKCompanionAppBundleIdentifier: bundleIdentifier,
      // Initial account setup requires the iPhone's WatchConnectivity bridge.
      // Direct Watch networking after setup does not make installation independent.
      WKRunsIndependentlyOfCompanionApp: false,
      NSMicrophoneUsageDescription: 'Record instructions for Lucid on your connected computer.',
      UIBackgroundModes: ['audio'],
      ITSAppUsesNonExemptEncryption: false,
    })
  );
  const catalog = path.join(destination, 'Assets.xcassets', 'AppIcon.appiconset');
  fs.mkdirSync(catalog, { recursive: true });
  fs.copyFileSync(path.join(projectRoot, 'assets/images/icon.png'), path.join(catalog, 'icon.png'));
  fs.writeFileSync(
    path.join(catalog, 'Contents.json'),
    JSON.stringify({
      images: [
        { filename: 'icon.png', idiom: 'universal', platform: 'watchos', size: '1024x1024' },
      ],
      info: { author: 'xcode', version: 1 },
    })
  );
  const targets = project.pbxNativeTargetSection();
  // Expo's template omits these empty sections; node-xcode otherwise silently
  // skips the dependency and the iPhone archive may omit the Watch executable.
  project.hash.project.objects.PBXTargetDependency ??= {};
  project.hash.project.objects.PBXContainerItemProxy ??= {};
  let targetId = Object.keys(targets).find(
    (key) => !key.endsWith('_comment') && targets[key].name?.replaceAll('"', '') === TARGET
  );
  if (!targetId) {
    // node-xcode supplies the embedding/dependency wiring for watch2_app.
    // The executable is a modern single-target watchOS application.
    const target = project.addTarget(
      TARGET,
      'watch2_app',
      TARGET,
      `${bundleIdentifier}.watchkitapp`
    );
    targetId = target.uuid;
    target.pbxNativeTarget.productType = '"com.apple.product-type.application"';
    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', targetId);
    project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', targetId);
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', targetId);
    const group = project.addPbxGroup([], TARGET, '.', 'SOURCE_ROOT');
    project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
    for (const file of swiftFiles)
      project.addSourceFile(`${TARGET}/${path.basename(file)}`, { target: targetId }, group.uuid);
    if (!project.pbxGroupByName('Resources')) {
      const resources = project.addPbxGroup([], 'Resources', '.', 'SOURCE_ROOT');
      project.addToPbxGroup(resources.uuid, project.getFirstProject().firstProject.mainGroup);
    }
    project.addResourceFile(`${TARGET}/Assets.xcassets`, { target: targetId }, group.uuid);
  }
  const target = targets[targetId];
  const host = project.getFirstTarget();
  const dependencies = project.hash.project.objects.PBXTargetDependency;
  if (
    !host.firstTarget.dependencies.some((item) => dependencies[item.value]?.target === targetId)
  ) {
    project.addTargetDependency(host.uuid, [targetId]);
  }
  const list = project.pbxXCConfigurationList()[target.buildConfigurationList];
  for (const item of list.buildConfigurations) {
    const settings = project.pbxXCBuildConfigurationSection()[item.value].buildSettings;
    Object.assign(settings, {
      SDKROOT: 'watchos',
      SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
      WATCHOS_DEPLOYMENT_TARGET: '10.0',
      TARGETED_DEVICE_FAMILY: '4',
      SWIFT_VERSION: '5.0',
      PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier}.watchkitapp"`,
      INFOPLIST_FILE: `"${TARGET}/Info.plist"`,
      GENERATE_INFOPLIST_FILE: 'NO',
      ASSETCATALOG_COMPILER_APPICON_NAME: 'AppIcon',
      CURRENT_PROJECT_VERSION: buildNumber,
      MARKETING_VERSION: version,
      DEVELOPMENT_TEAM: team,
      CODE_SIGN_STYLE: 'Automatic',
      SWIFT_EMIT_LOC_STRINGS: 'YES',
      SKIP_INSTALL: 'YES',
      LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks"',
    });
  }
  return targetId;
}

const withWatchCapture = (config) => {
  const appExtensions = config.extra?.eas?.build?.experimental?.ios?.appExtensions ?? [];
  config.extra = {
    ...config.extra,
    eas: {
      ...config.extra?.eas,
      build: {
        ...config.extra?.eas?.build,
        experimental: {
          ...config.extra?.eas?.build?.experimental,
          ios: {
            ...config.extra?.eas?.build?.experimental?.ios,
            appExtensions: [
              ...appExtensions.filter((item) => item.targetName !== TARGET),
              {
                targetName: TARGET,
                bundleIdentifier: `${config.ios.bundleIdentifier}.watchkitapp`,
                entitlements: {},
              },
            ],
          },
        },
      },
    },
  };
  return withXcodeProject(config, (config) => {
    configureWatchProject(config.modResults, {
      platformRoot: config.modRequest.platformProjectRoot,
      projectRoot: config.modRequest.projectRoot,
      bundleIdentifier: config.ios.bundleIdentifier,
      team: config.ios.appleTeamId,
      version: config.version,
      buildNumber: config.ios.buildNumber,
    });
    return config;
  });
};
module.exports = withWatchCapture;
module.exports.configureWatchProject = configureWatchProject;
