const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const xcode = require('xcode');
const { configureCodingActivity } = require('./withCodingActivity');
test('clean prebuild embeds the activity extension once and preserves shared attributes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lucidity-activity-plugin-'));
  try {
    execFileSync('tar', ['-xzf', path.join(path.dirname(require.resolve('expo/package.json')), 'template.tgz'), '-C', root,
      'package/ios/HelloWorld.xcodeproj/project.pbxproj']);
    const platformRoot = path.join(root, 'package/ios');
    const project = xcode.project(path.join(platformRoot, 'HelloWorld.xcodeproj/project.pbxproj')).parseSync();
    const projectRoot = path.dirname(require.resolve('../package.json'));
    const options = { platformRoot, projectRoot, bundleIdentifier: 'com.lucidity.test', team: 'TESTTEAM', version: '1.0', buildNumber: '1' };
    const id = configureCodingActivity(project, options), once = project.writeSync();
    assert.equal(configureCodingActivity(project, options), id); assert.equal(project.writeSync(), once);
    const host = project.getFirstTarget().firstTarget;
    assert.ok(host.dependencies.some(dep => project.hash.project.objects.PBXTargetDependency[dep.value]?.target === id));
    const embed = Object.values(project.hash.project.objects.PBXCopyFilesBuildPhase).find(p => p.name === '"Copy Files"' || p.name === '"Embed App Extensions"');
    assert.ok(embed?.files.length === 1);
    assert.equal(fs.readFileSync(path.join(platformRoot, 'LucidityCodingActivity/CodingActivityAttributes.swift'), 'utf8'),
      fs.readFileSync(path.join(projectRoot, 'modules/quick-capture/ios/CodingActivityAttributes.swift'), 'utf8'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
