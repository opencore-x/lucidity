const { withXcodeProject, withInfoPlist } = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');
const plist = require('@expo/plist').default;
const TARGET = 'LucidityCodingActivity';
function configureCodingActivity(project, { platformRoot, projectRoot, bundleIdentifier, team, version, buildNumber }) {
  const destination = path.join(platformRoot, TARGET);
  fs.mkdirSync(destination, { recursive: true });
  fs.copyFileSync(path.join(projectRoot, 'modules/quick-capture/ios/CodingActivityAttributes.swift'), path.join(destination, 'CodingActivityAttributes.swift'));
  for (const file of ['CodingActivityWidget.swift', 'CodingActivityCard.swift'])
    fs.copyFileSync(path.join(projectRoot, 'widgets/CodingActivity', file), path.join(destination, file));
  fs.writeFileSync(path.join(destination, 'Info.plist'), plist.build({
    CFBundleDisplayName: 'Coding sessions', CFBundleName: '$(PRODUCT_NAME)', CFBundleExecutable: '$(EXECUTABLE_NAME)',
    CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)', CFBundlePackageType: 'XPC!',
    CFBundleShortVersionString: version, CFBundleVersion: buildNumber,
    NSExtension: { NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' },
  }));
  project.hash.project.objects.PBXTargetDependency ??= {};
  project.hash.project.objects.PBXContainerItemProxy ??= {};
  const targets = project.pbxNativeTargetSection();
  let targetId = Object.keys(targets).find(key => !key.endsWith('_comment') && targets[key].name?.replaceAll('"', '') === TARGET);
  if (!targetId) {
    const target = project.addTarget(TARGET, 'app_extension', TARGET, `${bundleIdentifier}.codingactivity`);
    targetId = target.uuid;
    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', targetId);
    project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', targetId);
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', targetId);
    const group = project.addPbxGroup([], TARGET, '.', 'SOURCE_ROOT');
    project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
    for (const file of ['CodingActivityAttributes.swift', 'CodingActivityWidget.swift', 'CodingActivityCard.swift'])
      project.addSourceFile(`${TARGET}/${file}`, { target: targetId }, group.uuid);
  }
  const host = project.getFirstTarget();
  if (!host.firstTarget.dependencies.some(dep => project.hash.project.objects.PBXTargetDependency[dep.value]?.target === targetId))
    project.addTargetDependency(host.uuid, [targetId]);
  for (const config of project.pbxXCConfigurationList()[targets[targetId].buildConfigurationList].buildConfigurations) {
    Object.assign(project.pbxXCBuildConfigurationSection()[config.value].buildSettings, {
      SDKROOT: 'iphoneos', SUPPORTED_PLATFORMS: '"iphoneos iphonesimulator"', IPHONEOS_DEPLOYMENT_TARGET: '17.0',
      TARGETED_DEVICE_FAMILY: '"1,2"', SWIFT_VERSION: '5.0', PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier}.codingactivity"`,
      INFOPLIST_FILE: `"${TARGET}/Info.plist"`, GENERATE_INFOPLIST_FILE: 'NO', APPLICATION_EXTENSION_API_ONLY: 'YES',
      CURRENT_PROJECT_VERSION: buildNumber, MARKETING_VERSION: version, DEVELOPMENT_TEAM: team, CODE_SIGN_STYLE: 'Automatic',
      SKIP_INSTALL: 'YES', LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"',
    });
  }
  return targetId;
}
module.exports = config => {
  const extensions = config.extra?.eas?.build?.experimental?.ios?.appExtensions ?? [];
  config.extra = { ...config.extra, eas: { ...config.extra?.eas, build: { ...config.extra?.eas?.build,
    experimental: { ...config.extra?.eas?.build?.experimental, ios: { ...config.extra?.eas?.build?.experimental?.ios,
      appExtensions: [...extensions.filter(e => e.targetName !== TARGET), {
        targetName: TARGET, bundleIdentifier: `${config.ios.bundleIdentifier}.codingactivity`, entitlements: {},
      }],
    } },
  } } };
  config = withInfoPlist(config, c => {
    c.modResults.NSSupportsLiveActivities = true;
    c.modResults.CodingActivityAPIURL = (process.env.EXPO_PUBLIC_ROOM_API_URL || process.env.EXPO_PUBLIC_HOSTED_API_URL || 'https://api.lucidity.build').replace(/\/$/, '');
    return c;
  });
  return withXcodeProject(config, c => {
    configureCodingActivity(c.modResults, { platformRoot: c.modRequest.platformProjectRoot, projectRoot: c.modRequest.projectRoot,
      bundleIdentifier: c.ios.bundleIdentifier, team: c.ios.appleTeamId, version: c.version, buildNumber: c.ios.buildNumber });
    return c;
  });
};
module.exports.configureCodingActivity = configureCodingActivity;
