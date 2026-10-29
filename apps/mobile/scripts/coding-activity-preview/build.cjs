/* global __dirname */
// Standalone native host that embeds the production WidgetKit extension. No React Native build or live account.
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const xcode = require('xcode'), plist = require('@expo/plist').default;
const { configureCodingActivity } = require('../../plugins/withCodingActivity');
const projectRoot = path.resolve(__dirname, '../..');
const out = process.argv[2] || '/tmp/lucidity-coding-preview';
fs.mkdirSync(out, { recursive: true });
const template = path.join(path.dirname(require.resolve('expo/package.json')), 'template.tgz');
cp.execFileSync('tar', ['-xzf', template, '-C', out, 'package/ios/HelloWorld.xcodeproj/project.pbxproj']);
const platformRoot = path.join(out, 'package/ios'), file = path.join(platformRoot, 'HelloWorld.xcodeproj/project.pbxproj');
const project = xcode.project(file).parseSync();
const host = project.getFirstTarget();
host.firstTarget.buildPhases = []; host.firstTarget.dependencies = [];
project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', host.uuid);
project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', host.uuid);
project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', host.uuid);
const group = project.addPbxGroup([], 'Preview', '.', 'SOURCE_ROOT');
project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
fs.copyFileSync(path.join(__dirname, 'Preview.swift'), path.join(platformRoot, 'Preview.swift'));
fs.copyFileSync(path.join(projectRoot, 'modules/quick-capture/ios/CodingActivityAttributes.swift'), path.join(platformRoot, 'CodingActivityAttributes.swift'));
fs.copyFileSync(path.join(projectRoot, 'widgets/CodingActivity/CodingActivityCard.swift'), path.join(platformRoot, 'CodingActivityCard.swift'));
for (const name of ['Preview.swift', 'CodingActivityAttributes.swift', 'CodingActivityCard.swift']) project.addSourceFile(name, { target: host.uuid }, group.uuid);
fs.writeFileSync(path.join(platformRoot, 'Preview.plist'), plist.build({
  CFBundleName: 'Activity preview', CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)', CFBundleExecutable: '$(EXECUTABLE_NAME)',
  CFBundlePackageType: 'APPL', CFBundleShortVersionString: '1.0', CFBundleVersion: '1', NSSupportsLiveActivities: true,
  UILaunchScreen: {}, CFBundleURLTypes: [{ CFBundleURLSchemes: ['lucidity-preview'] }],
}));
for (const config of project.pbxXCConfigurationList()[host.firstTarget.buildConfigurationList].buildConfigurations) {
  const row = project.pbxXCBuildConfigurationSection()[config.value]; delete row.baseConfigurationReference;
  row.buildSettings = { PRODUCT_NAME: 'ActivityPreview', PRODUCT_BUNDLE_IDENTIFIER: 'com.lucidity.activitypreview',
    INFOPLIST_FILE: 'Preview.plist', IPHONEOS_DEPLOYMENT_TARGET: '17.0', SWIFT_VERSION: '5.0', TARGETED_DEVICE_FAMILY: '"1,2"',
    SDKROOT: 'iphoneos', SUPPORTED_PLATFORMS: '"iphoneos iphonesimulator"', CODE_SIGN_STYLE: 'Automatic' };
}
configureCodingActivity(project, { platformRoot, projectRoot, bundleIdentifier: 'com.lucidity.activitypreview', team: 'H4JB3X394X', version: '1.0', buildNumber: '1' });
fs.writeFileSync(file, project.writeSync());
console.log(file);
