import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { installMac, macApp } from '../install-mac.mjs';
import { fileDigest } from '../runtime-artifacts.mjs';

const version = '0.7.0';
const daemon = '0.19.0';
const digests = {
  arm64: '24b428fdcd654dc4f149a0f04807fbfbf45177ed85d4d95489c7efde2fdaadc7',
  x64: '76be4313f09a188b575a9322d759747751b0205db76fb26d07d367217a006637',
};

export async function downloadMacBaseline() {
  const { arch, platform } = process;
  assert(platform === 'darwin' && Object.hasOwn(digests, arch) && process.env.GITHUB_ACTIONS === 'true' &&
    process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.env.RUNNER_OS === 'macOS' &&
    process.env.RUNNER_ARCH === (arch === 'arm64' ? 'ARM64' : 'X64'), 'Expected a matching hosted Mac');
  const directory = join(await realpath(process.env.RUNNER_TEMP), 'baseline');
  await mkdir(directory, { mode: 0o700 });
  const path = join(directory, 'baseline.dmg');
  const url = `https://github.com/opencore-x/lucidity-releases/releases/download/desktop-v${version}/Lucidity-Code-${version}-darwin-${arch}.dmg`;
  await promisify(execFile)('/usr/bin/curl', ['--fail', '--silent', '--show-error', '--location',
    '--proto', '=https', '--proto-redir', '=https', '--max-time', '240', '--max-filesize', String(1024 ** 3),
    url, '-o', path], { timeout: 250_000 });
  const { size } = await lstat(path);
  assert(size > 0 && size <= 1024 ** 3);
  const sha256 = digests[arch];
  assert.equal(await fileDigest(path, 'sha256', 'hex', size), sha256, 'Published Mac baseline checksum differs');
  return { path, sha256, version, daemon, directory, arch };
}

export async function installMacBaseline(baseline) {
  const destination = join(baseline.directory, macApp);
  const binary = await installMac({ image: baseline.path, destination, version: baseline.version, arch: baseline.arch });
  return { binary, resources: join(destination, 'Contents', 'Resources') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.env.REHEARSAL_TARGET, 'darwin-' + process.arch);
  await installMacBaseline(await downloadMacBaseline());
}
