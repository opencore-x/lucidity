import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { archiveTar } from './archive-tools.mjs';

const version = 'v22.24.0';
const maxArchiveBytes = 96 * 1024 ** 2;
// Official release manifest at https://nodejs.org/dist/v22.24.0/SHASUMS256.txt.
const sha256 = {
  'darwin-arm64': '3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b',
  'darwin-x64': 'c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741',
  'win32-x64': '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366',
};

export function nodeDistribution(platform) {
  assert(Object.hasOwn(sha256, platform), 'Unsupported Desktop toolchain target');
  const windows = platform === 'win32-x64';
  const directory = `node-${version}-${windows ? 'win-x64' : platform}`;
  const filename = `${directory}.${windows ? 'zip' : 'tar.gz'}`;
  return { platform, version, directory, filename, sha256: sha256[platform], url: `https://nodejs.org/dist/${version}/${filename}` };
}

export async function verifyNodeDownload(response, output, expected) {
  assert(response.ok && response.body, `Official Node download returned HTTP ${response.status}`);
  let bytes = 0;
  const digest = createHash('sha256');
  const bounded = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > maxArchiveBytes) return callback(Error('Official Node archive exceeds the download limit'));
      digest.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(response.body, bounded, createWriteStream(output, { flags: 'wx', mode: 0o600 }));
  assert.equal(digest.digest('hex'), expected, 'Official Node archive SHA-256 mismatch');
}

export async function provisionHostedNode(platform, destination) {
  const { directory, filename, url, sha256, version } = nodeDistribution(platform);
  await mkdir(destination, { mode: 0o700 });
  const archive = join(destination, filename);
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
    await verifyNodeDownload(response, archive, sha256);
    execFileSync(archiveTar, ['-xf', archive, '-C', destination], { timeout: 120_000 });
    await rm(archive);
    const root = join(destination, directory);
    const windows = platform === 'win32-x64';
    const nodeBinary = join(root, windows ? 'node.exe' : 'bin/node');
    const npmDirectory = join(root, windows ? 'node_modules/npm' : 'lib/node_modules/npm');
    const npmCli = join(npmDirectory, 'bin/npm-cli.js');
    const run = args => execFileSync(nodeBinary, args, { encoding: 'utf8', timeout: 30_000 }).trim();
    assert.equal(run(['-p', 'process.platform + "-" + process.arch + " " + process.version']), `${platform} ${version}`,
      'Node executable does not match the expected version and architecture');
    return { platform, version, sha256, npmVersion: run([npmCli, '--version']), npmDirectory, npmCli,
      nodeBinary, nodeLicense: join(root, 'LICENSE') };
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}
