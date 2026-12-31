import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, lstat, mkdtemp, mkdir, realpath, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { userInfo } from 'node:os';
import path from 'node:path';
import { windowsTesterProduct } from '../../apps/desktop/scripts/installer-config.mjs';
import { installMac, macApp } from './install-mac.mjs';
import { installWindows } from './install-windows.mjs';
import { fileDigest } from './runtime-artifacts.mjs';

const windowsExe = windowsTesterProduct + '.exe';
const stable = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

async function installerSize(file) {
  assert(path.isAbsolute(file), 'Use an absolute verified installer path');
  const info = await lstat(file);
  assert(info.isFile() && info.size > 0 && info.size <= 1024 ** 3, 'Invalid native installer file or size');
  return info.size;
}

async function install({ file, size, sha512, destination, version, windows }) {
  if (!windows) {
    assert.equal(await fileDigest(file, 'sha512', 'base64', size), sha512, 'Mac installer checksum differs');
    const bundle = path.join(destination, macApp);
    const binary = await installMac({ image: file, destination: bundle, version, arch: process.arch });
    return { binary, resources: path.join(bundle, 'Contents', 'Resources') };
  }
  const env = process.env;
  const names = ['GITHUB_ACTIONS', 'RUNNER_ENVIRONMENT', 'RUNNER_OS', 'RUNNER_TEMP', 'SystemRoot', 'WINDIR',
    'PATH', 'ComSpec', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'USERPROFILE', 'LOCALAPPDATA',
    'APPDATA', 'TEMP', 'TMP'];
  const childEnv = Object.fromEntries(names.filter(name => env[name] !== undefined).map(name => [name, env[name]]));
  const binary = await installWindows({ directory: path.dirname(file),
    installer: { name: path.basename(file), size, sha512 }, destination, executable: windowsExe, env: childEnv });
  const powerShell = path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const actual = execFileSync(powerShell, ['-NoProfile', '-NonInteractive', '-Command',
    '(Get-Item -LiteralPath $env:LUCIDITY_TEST_BINARY -ErrorAction Stop).VersionInfo.ProductVersion'], {
    env: { ...childEnv, LUCIDITY_TEST_BINARY: binary }, encoding: 'utf8', timeout: 30_000,
  }).trim();
  assert(actual === version || actual === version + '.0', 'Installed Windows version differs');
  return { binary, resources: path.join(destination, 'resources') };
}

async function fingerprints(root, files) {
  assert(Array.isArray(files) && files.length > 0 && files.length <= 16, 'Select retained files in both data roots');
  assert.equal(await realpath(root), root, 'Retained data root must be inside the disposable workspace');
  const entries = new Map();
  for (const name of files) {
    assert(typeof name === 'string' && name.length <= 240 && name.split('/').every(part =>
      /^[A-Za-z0-9_.-]+$/.test(part) && !part.endsWith('.')), 'Use a relative retained file path');
    const key = name.toLowerCase();
    assert(!entries.has(key), 'Duplicate retained file path');
    const file = path.join(root, name);
    assert.equal(await realpath(file), file, 'Retained file must be inside its data root');
    const info = await lstat(file);
    assert(info.isFile() && info.size > 0 && info.size <= 1024 ** 2, 'Expected a bounded retained file');
    entries.set(key, await fileDigest(file, 'sha256', 'hex', info.size));
  }
  return entries;
}

// The baseline observer closes the app before the replacement. Both installs
// use the same destination, profile and daemon roots.
export async function observeInPlaceUpgrade({ destination, profile, daemonData, installBaseline, installCandidate,
  verifyInstalled, observeBaseline, observeCandidate }) {
  const directories = { profile, daemonData };
  const before = await installBaseline(destination);
  const selected = await observeBaseline({ ...before, ...directories });
  const previousProfile = await fingerprints(profile, selected.profile);
  const previousData = await fingerprints(daemonData, selected.daemonData);
  const profileFiles = [...selected.profile], daemonFiles = [...selected.daemonData];
  const after = await installCandidate(destination);
  assert.equal(after.binary, before.binary, 'Upgrade moved the installation');
  const seal = await verifyInstalled(after.resources);
  await observeCandidate({ ...after, ...directories });
  assert.deepEqual(await fingerprints(profile, profileFiles), previousProfile, 'Desktop profile changed during upgrade');
  assert.deepEqual(await fingerprints(daemonData, daemonFiles), previousData, 'Daemon data changed during upgrade');
  return seal;
}

/** Run one install scenario using inputs provided by withNativeAcceptanceInputs. */
export async function observeNativeInstallation({ version, candidate, baseline, macRunnerHome }, observers) {
  const windows = process.platform === 'win32' && process.arch === 'x64';
  const mac = process.platform === 'darwin' && ['arm64', 'x64'].includes(process.arch);
  assert((windows || mac) && process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted',
    'Require a disposable hosted native runner');
  if (macRunnerHome !== undefined) assert(mac && macRunnerHome === await realpath(userInfo().homedir),
    'Require the disposable macOS runner login');
  assert.match(version, stable);
  assert.equal(path.basename(candidate.path), candidate.installer.path, 'Candidate filename differs from the verified receipt');
  assert.match(candidate.installer.sha512, /^[A-Za-z0-9+/]{86}==$/);
  const size = await installerSize(candidate.path);
  const installCandidate = destination => install({ file: candidate.path, size, sha512: candidate.installer.sha512,
    version, destination, windows });
  const root = await mkdtemp(path.join(await realpath(process.env.RUNNER_TEMP), 'native-install-'));
  try {
    const destination = path.join(root, 'app');
    const profile = path.join(root, 'profile');
    const home = macRunnerHome ?? path.join(root, 'home');
    const daemonData = path.join(home, '.lucidity');
    if (!macRunnerHome) await mkdir(home, { mode: 0o700 });
    if (mac) await mkdir(destination, { mode: 0o700 });
    const observeCandidate = installed => observers.candidate({ ...installed, home });
    if (!baseline) {
      const app = await installCandidate(destination);
      const seal = await candidate.verifyInstalled(app.resources);
      await observeCandidate({ ...app, profile, daemonData });
      return seal;
    }
    assert.match(baseline.version, stable);
    assert(baseline.version.localeCompare(version, 'en', { numeric: true }) < 0, 'Upgrade requires an older reviewed baseline');
    assert.match(baseline.sha256, /^[a-f0-9]{64}$/);
    const baselineSize = await installerSize(baseline.path);
    const priorInstaller = path.join(root, path.basename(baseline.path));
    await copyFile(baseline.path, priorInstaller, constants.COPYFILE_EXCL);
    assert.equal(await fileDigest(priorInstaller, 'sha256', 'hex', baselineSize), baseline.sha256,
      'Baseline installer differs from its reviewed checksum');
    const sha512 = await fileDigest(priorInstaller, 'sha512', 'base64', baselineSize);
    return await observeInPlaceUpgrade({ destination, profile, daemonData, installCandidate,
      verifyInstalled: candidate.verifyInstalled, observeCandidate,
      observeBaseline: installed => observers.baseline({ ...installed, home }),
      installBaseline: destination => install({ file: priorInstaller, size: baselineSize, sha512,
        version: baseline.version, destination, windows }),
    });
  } finally {
    // Cleanup may need the installed app and its signed-in profile.
    await observers.finish?.();
    await rm(root, { recursive: true, force: true });
  }
}
