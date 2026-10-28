import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/** Resolve from a clean package, including every platform's optional dependencies. */
export function lockNpmPackage(directory, npmCli, scratch) {
  if (existsSync(join(directory, 'node_modules')) || existsSync(join(directory, 'package-lock.json')) || existsSync(join(directory, 'npm-shrinkwrap.json')))
    throw new Error('Generate the published lock in a fresh staging package');
  const env = {};
  for (const key of ['PATH', 'HOME', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL'])
    if (process.env[key] !== undefined) env[key] = process.env[key];
  const user = join(scratch, 'user.npmrc'), global = join(scratch, 'global.npmrc');
  writeFileSync(user, '', { mode: 0o600 }); writeFileSync(global, '', { mode: 0o600 });
  const options = ['--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org/',
    `--userconfig=${user}`, `--globalconfig=${global}`, `--cache=${join(scratch, 'cache')}`];
  const run = (args) => execFileSync(process.execPath, [npmCli, ...args, ...options],
    { cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 5 * 60_000, maxBuffer: 1024 * 1024 });
  run(['install', '--package-lock-only', '--lockfile-version=3', '--install-links=false', '--include=optional']);
  run(['shrinkwrap']);
  const lock = JSON.parse(readFileSync(join(directory, 'npm-shrinkwrap.json'), 'utf8'));
  if (lock.lockfileVersion !== 3) throw new Error('Expected a version-3 published dependency lock');
  return lock;
}
