import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileDigest } from './runtime-artifacts.mjs';

export function windowsInstallerDeadline(baselineVerification = false) {
  assert.equal(typeof baselineVerification, 'boolean', 'Baseline verification must be an explicit opt-in');
  return baselineVerification ? 180_000 : 120_000;
}

export function verifyWindowsProductVersion(binary, version, env, run = execFileSync) {
  const powershell = path.win32.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const actual = run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    '[System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:LUCIDITY_TEST_BINARY).ProductVersion'], {
    env: { ...env, LUCIDITY_TEST_BINARY: binary }, encoding: 'utf8', timeout: 30_000,
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, maxBuffer: 16_384,
  }).trim();
  assert(actual === version || actual === version + '.0', 'Installed Windows version differs');
}

async function filePresence(file) {
  const info = await lstat(file).catch(() => undefined);
  return info?.isFile() && info.size > 0 ? 'present' : 'absent';
}

/** Install verified NSIS bytes on the disposable Windows job's user account. */
export async function installWindows({ directory, installer, destination, executable, env = process.env, report, baselineVerification }) {
  assert(process.platform === 'win32' && process.arch === 'x64' && env.GITHUB_ACTIONS === 'true' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Windows', 'Require disposable hosted Windows x64');
  assert(path.isAbsolute(directory) && path.isAbsolute(destination));
  assert.match(installer.name, /^[A-Za-z0-9-][A-Za-z0-9._ -]*\.exe$/);
  assert.match(executable, /^[A-Za-z0-9-][A-Za-z0-9._ ()-]*\.exe$/);
  assert.match(installer.sha512, /^[A-Za-z0-9+/]{86}==$/);
  assert(Number.isSafeInteger(installer.size) && installer.size > 0 && installer.size <= 1024 ** 3);
  const work = await realpath(env.RUNNER_TEMP);
  const parent = await realpath(path.dirname(destination));
  const scope = path.relative(work, parent);
  assert(scope && !scope.startsWith('..') && !path.isAbsolute(scope), 'Install inside an isolated runner directory');
  const existing = await lstat(destination).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) assert(existing.isDirectory() && !existing.isSymbolicLink(), 'Expected a private installation directory');
  const installerPath = path.join(directory, installer.name);
  assert.equal(await fileDigest(installerPath, 'sha512', 'base64', installer.size), installer.sha512, 'Windows installer checksum differs');
  const childEnv = { ...env };
  delete childEnv.GH_TOKEN;
  delete childEnv.GITHUB_TOKEN;
  const binary = path.join(destination, executable);
  const timeout = windowsInstallerDeadline(baselineVerification);
  const started = performance.now();
  report?.(`silent-install-start limit-ms=${timeout}`);
  try {
    execFileSync(installerPath, ['/S', `/D=${destination}`], { timeout, stdio: 'ignore', windowsHide: true, env: childEnv });
  } catch (error) {
    if (report) {
      const elapsed = Math.round(performance.now() - started);
      const outcome = error.code === 'ETIMEDOUT' ? 'timeout' : 'failed';
      const exe = await filePresence(binary);
      let resources = '';
      if (outcome === 'timeout') {
        const setup = path.join(destination, 'resources', 'daemon-setup');
        const [manifest, archive] = await Promise.all([
          filePresence(path.join(setup, 'manifest.json')), filePresence(path.join(setup, 'runtime.tgz')),
        ]);
        resources = ` setup-manifest=${manifest} setup-archive=${archive}`;
      }
      report(`silent-install-${outcome} elapsed-ms=${elapsed} expected-exe=${exe}${resources}`);
      throw Error('Silent Windows installer did not complete');
    }
    throw error;
  }
  report?.(`silent-install-returned elapsed-ms=${Math.round(performance.now() - started)}`);
  const info = await lstat(binary);
  assert(info.isFile() && info.size > 0, 'The expected installed executable is missing');
  report?.('expected-installed-exe-present');
  return binary;
}
