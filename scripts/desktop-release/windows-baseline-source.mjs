import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installerConfig } from '../../apps/desktop/scripts/installer-config.mjs';
import { command } from '../prerelease/verify.mjs';

export const windowsBaseline = Object.freeze({
  commit: 'af27de1ed79174ce6be3f7d8e1175deffe510974',
  tree: '528970914760ee4a3acec5431324b7db45de5ce0',
  version: '0.7.2',
  daemonVersion: '0.19.2',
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

export function verifyHistoricalCheckout(directory, run = execFileSync) {
  const git = (...args) => run('git', ['-C', directory, ...args], { encoding: 'utf8' }).trim();
  assert.equal(git('rev-parse', 'HEAD'), windowsBaseline.commit, 'Wrong historical checkout commit');
  assert.equal(git('rev-parse', 'HEAD^{tree}'), windowsBaseline.tree, 'Wrong historical checkout tree');
  assert.equal(git('status', '--porcelain'), '', 'Historical checkout is dirty');
}

export function requireUpgradeVersions(desktop, daemon, npm) {
  const stable = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
  assert.equal(daemon, npm, 'Managed and standalone daemon versions differ');
  for (const [candidate, base] of [[desktop, windowsBaseline.version], [daemon, windowsBaseline.daemonVersion]]) {
    assert.match(candidate, stable, 'Expected a stable candidate version');
    assert(candidate.localeCompare(base, 'en', { numeric: true }) > 0, 'Candidate must upgrade the pinned baseline');
  }
}

export function requireCandidateUpgrade(source, readVersion = version) {
  requireUpgradeVersions(source.version, readVersion(source.commit, 'apps/daemon/package.json'), source.daemon);
}

// Run from the trusted tooling checkout before executing anything in the historical source.
export async function verifyWindowsBaselineSource(releaseCommit, baselineCommit, directory) {
  assert.match(releaseCommit ?? '', /^[0-9a-f]{40}$/, 'Pin the full candidate commit');
  assert.equal(baselineCommit, windowsBaseline.commit, 'Use the reviewed Windows baseline commit');
  if (directory) verifyHistoricalCheckout(directory);
  const baselineFile = path => directory
    ? execFileSync('git', ['-C', directory, 'show', `${baselineCommit}:${path}`], { encoding: 'utf8' }).trim()
    : file(baselineCommit, path);
  if (!directory) assert.equal(git('rev-parse', `${baselineCommit}^{tree}`), windowsBaseline.tree, 'Unexpected Windows baseline tree');
  const releaseTree = git('rev-parse', `${releaseCommit}^{tree}`);
  assert.equal(git('rev-parse', 'HEAD'), releaseCommit, 'Use the candidate tooling checkout');
  requireCandidateUpgrade({ commit: releaseCommit, version: version(releaseCommit, 'apps/desktop/package.json'),
    daemon: version(releaseCommit, 'npm/package.json') });
  assert.equal(JSON.parse(baselineFile('apps/desktop/package.json')).version, windowsBaseline.version);
  for (const path of ['apps/daemon/package.json', 'npm/package.json'])
    assert.equal(JSON.parse(baselineFile(path)).version, windowsBaseline.daemonVersion);

  assert.equal(baselineFile(identityPath), file(releaseCommit, identityPath),
    'The Windows Electron profile selection changed');
  const config = Buffer.from(baselineFile(installerPath)).toString('base64');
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
    const [release, baseline, historical, ...extra] = process.argv.slice(2);
    assert(!extra.length, 'Usage: node windows-baseline-source.mjs RELEASE_COMMIT BASELINE_COMMIT [HISTORICAL_CHECKOUT]');
    console.log(JSON.stringify(await verifyWindowsBaselineSource(release, baseline, historical), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
