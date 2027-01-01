import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileDigest } from './runtime-artifacts.mjs';

/** Install verified NSIS bytes on the disposable Windows job's user account. */
export async function installWindows({ directory, installer, destination, executable, env = process.env, report }) {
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
  const started = performance.now();
  report?.('silent-install-start');
  try {
    execFileSync(installerPath, ['/S', `/D=${destination}`], { timeout: 120_000, stdio: 'inherit', env: childEnv });
  } catch (error) {
    if (report) {
      const elapsed = Math.round(performance.now() - started);
      const output = await lstat(binary).catch(() => undefined);
      const outcome = error.code === 'ETIMEDOUT' ? 'timeout' : 'failed';
      report(`silent-install-${outcome} elapsed-ms=${elapsed} expected-exe=${output?.isFile() ? 'present' : 'absent'}`);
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
