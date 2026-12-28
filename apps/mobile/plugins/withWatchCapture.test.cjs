const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const xcode = require('xcode');
const plist = require('@expo/plist').default;
const { configureWatchProject } = require('./withWatchCapture');

test('prebuild embeds the complication in the Watch app and is repeatable', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lucidity-watch-plugin-'));
  try {
    const template = path.join(path.dirname(require.resolve('expo/package.json')), 'template.tgz');
    execFileSync('tar', [
      '-xzf',
      template,
      '-C',
      root,
      'package/ios/HelloWorld.xcodeproj/project.pbxproj',
    ]);
    const platformRoot = path.join(root, 'package/ios');
    const projectFile = path.join(platformRoot, 'HelloWorld.xcodeproj/project.pbxproj');
    const project = xcode.project(projectFile).parseSync();
    const options = {
      platformRoot,
      projectRoot: path.dirname(require.resolve('../package.json')),
      bundleIdentifier: 'com.lucidity.test',
      team: 'TESTTEAM',
      version: '1.2.3',
      buildNumber: '7',
      displayName: 'Lucidity Build',
    };
    const targetId = configureWatchProject(project, options);
    const once = project.writeSync();
    assert.equal(configureWatchProject(project, options), targetId);
    assert.equal(project.writeSync(), once);
    fs.writeFileSync(projectFile, once);
    const restored = xcode.project(projectFile).parseSync();
    const target = restored.pbxNativeTargetSection()[targetId];
    assert.equal(target.productType, '"com.apple.product-type.application"');
    const host = restored.getFirstTarget().firstTarget;
    assert.ok(
      host.dependencies.some(
        (dep) => restored.hash.project.objects.PBXTargetDependency[dep.value].target === targetId
      )
    );
    const embed = Object.values(restored.hash.project.objects.PBXCopyFilesBuildPhase).find(
      (phase) => phase.name === '"Embed Watch Content"'
    );
    assert.ok(embed && embed.files.length === 1);
    for (const config of restored.pbxXCConfigurationList()[target.buildConfigurationList]
      .buildConfigurations) {
      const settings = restored.pbxXCBuildConfigurationSection()[config.value].buildSettings;
      assert.equal(settings.SDKROOT, 'watchos');
      assert.equal(settings.WATCHOS_DEPLOYMENT_TARGET, '10.0');
      assert.equal(settings.PRODUCT_BUNDLE_IDENTIFIER, '"com.lucidity.test.watchkitapp"');
    }
    const info = plist.parse(
      fs.readFileSync(path.join(platformRoot, 'LucidityWatch/Info.plist'), 'utf8')
    );
    assert.equal(info.WKApplication, true);
    assert.equal(info.CFBundleDisplayName, 'Lucidity Build');
    assert.equal(info.WKCompanionAppBundleIdentifier, 'com.lucidity.test');
    assert.equal(info.WKRunsIndependentlyOfCompanionApp, false);
    assert.deepEqual(info.UIBackgroundModes, ['audio']);
    assert.equal(info.CFBundleVersion, '7');
    assert.deepEqual(info.CFBundleURLTypes[0].CFBundleURLSchemes, ['lucidity-watch']);
    const targets = restored.pbxNativeTargetSection();
    const complicationId = Object.keys(targets).find((key) =>
      !key.endsWith('_comment') && targets[key].name === '"LucidityWatchComplications"');
    assert.ok(complicationId);
    const complication = targets[complicationId];
    assert.equal(complication.productType, '"com.apple.product-type.app-extension"');
    const dependencies = restored.hash.project.objects.PBXTargetDependency;
    assert.ok(target.dependencies.some((dep) => dependencies[dep.value].target === complicationId));
    assert.ok(!host.dependencies.some((dep) => dependencies[dep.value].target === complicationId));
    const copyPhases = restored.hash.project.objects.PBXCopyFilesBuildPhase;
    const widgetEmbed = target.buildPhases.map((phase) => copyPhases[phase.value])
      .find((phase) => phase?.name === '"Embed App Extensions"');
    assert.ok(widgetEmbed);
    assert.equal(Number(widgetEmbed.dstSubfolderSpec), 13);
    assert.equal(widgetEmbed.files.length, 1);
    assert.equal(restored.pbxBuildFileSection()[widgetEmbed.files[0].value].fileRef,
      complication.productReference);
    for (const phase of host.buildPhases.map((p) => copyPhases[p.value]).filter(Boolean)) {
      assert.ok(!phase.files.some((f) =>
        restored.pbxBuildFileSection()[f.value].fileRef === complication.productReference));
    }
    for (const config of restored.pbxXCConfigurationList()[complication.buildConfigurationList].buildConfigurations) {
      const settings = restored.pbxXCBuildConfigurationSection()[config.value].buildSettings;
      assert.equal(settings.SDKROOT, 'watchos');
      assert.equal(settings.WATCHOS_DEPLOYMENT_TARGET, '10.0');
      assert.equal(settings.APPLICATION_EXTENSION_API_ONLY, 'YES');
      assert.equal(settings.PRODUCT_BUNDLE_IDENTIFIER, '"com.lucidity.test.watchkitapp.complications"');
      assert.equal(String(settings.CURRENT_PROJECT_VERSION), '7');
    }
    const widgetInfo = plist.parse(fs.readFileSync(
      path.join(platformRoot, 'LucidityWatchComplications/Info.plist'), 'utf8'));
    assert.equal(widgetInfo.NSExtension.NSExtensionPointIdentifier, 'com.apple.widgetkit-extension');
    assert.equal(widgetInfo.CFBundleDisplayName, 'Lucidity Build');
    assert.equal(widgetInfo.CFBundleVersion, info.CFBundleVersion);
    assert.equal(restored.pbxSourcesBuildPhaseObj(complicationId).files.length, 1);
    const sources = restored.pbxSourcesBuildPhaseObj(targetId).files;
    assert.equal(sources.length, 5);
    for (const entry of sources) {
      const buildFile = restored.pbxBuildFileSection()[entry.value];
      const reference = restored.pbxFileReferenceSection()[buildFile.fileRef];
      assert.ok(fs.existsSync(path.join(platformRoot, reference.path.replaceAll('"', ''))));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
