import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installerConfig } from '../../apps/desktop/scripts/installer-config.mjs';
import { command } from '../prerelease/verify.mjs';

export const windowsBaseline = Object.freeze({
  commit: '4eca2e1634280c301a7db74407aba82b6f3c95ae',
  tree: 'cb54313082848a900783842bd48d6734b85b8c44',
  version: '0.7.1',
  daemonVersion: '0.19.1',
});

const installerPath = 'apps/desktop/scripts/installer-config.mjs';
const identityPath = 'apps/desktop/src/applicationIdentity.ts';
const git = (...args) => command('git', args);
const file = (commit, path) => git('show', `${commit}:${path}`);
const version = (commit, path) => JSON.parse(file(commit, path)).version;
const tester = { desktop: '/desktop', application: '/app', output: '/output',
  electronVersion: '42.5.0', platform: 'win32', arch: 'x64', unsignedTest: true, windowsTester: true };

function windowsIdentity(config) {
  const { appId, productName, executableName, win, nsis } = config;
  return { appId, productName, executableName, target: win.target, nsis };
}

// Run from the trusted tooling checkout before executing anything in the historical source.
export async function verifyWindowsBaselineSource(releaseCommit, baselineCommit) {
  assert.match(releaseCommit ?? '', /^[0-9a-f]{40}$/, 'Pin the full 0.8.0 release commit');
  assert.equal(baselineCommit, windowsBaseline.commit, 'Use the reviewed Windows baseline commit');
  assert.equal(git('rev-parse', `${baselineCommit}^{tree}`), windowsBaseline.tree, 'Unexpected Windows baseline tree');
  const releaseTree = git('rev-parse', `${releaseCommit}^{tree}`);
  assert.equal(version(releaseCommit, 'apps/desktop/package.json'), '0.8.0', 'Expected the Desktop 0.8.0 release');
  assert.equal(version(releaseCommit, 'npm/package.json'), '0.20.1', 'Expected the 0.8.0 managed daemon');
  assert.equal(version(baselineCommit, 'apps/desktop/package.json'), windowsBaseline.version);
  for (const path of ['apps/daemon/package.json', 'npm/package.json'])
    assert.equal(version(baselineCommit, path), windowsBaseline.daemonVersion);

  assert.equal(file(releaseCommit, installerPath), file('HEAD', installerPath),
    'Use the installer configuration from the release tooling checkout');
  assert.equal(file(baselineCommit, identityPath), file(releaseCommit, identityPath),
    'The Windows Electron profile selection changed');
  const config = Buffer.from(file(baselineCommit, installerPath)).toString('base64');
  const baseline = await import(`data:text/javascript;base64,${config}`);
  const identity = windowsIdentity(baseline.installerConfig(tester));
  assert.deepEqual(identity, windowsIdentity(installerConfig(tester)), 'The Windows NSIS install identity changed');
  assert.equal(identity.appId, 'com.opencore.lucidity.code.tester');
  assert.equal(identity.nsis.perMachine, false);
  assert.equal(identity.nsis.deleteAppDataOnUninstall, false);
  return { baseline: windowsBaseline, release: { commit: releaseCommit, tree: releaseTree }, identity };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [release, baseline, ...extra] = process.argv.slice(2);
    assert(!extra.length, 'Usage: node windows-baseline-source.mjs RELEASE_COMMIT BASELINE_COMMIT');
    console.log(JSON.stringify(await verifyWindowsBaselineSource(release, baseline), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
