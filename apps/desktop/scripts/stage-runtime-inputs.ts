import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { create } from 'tar';
import { compareDaemonVersions, DaemonReleaseSchema } from '@lucidity/shared';
import { copyDaemonSetupInputs } from './daemon-setup-payload.js';

async function main() {
  const [managedConfig, toolchainFile, output, ...extra] = process.argv.slice(2);
  if (!managedConfig || !toolchainFile || !output || extra.length)
    throw Error('Usage: stage-runtime-inputs.ts MANAGED_CONFIG TOOLCHAIN_JSON ARCHIVE');
  const { release: declaration, npmCli } = JSON.parse(await readFile(managedConfig, 'utf8'));
  const toolchain = JSON.parse(await readFile(toolchainFile, 'utf8'));
  const release = DaemonReleaseSchema.parse(declaration);
  assert(npmCli === toolchain.npmCli &&
    compareDaemonVersions(toolchain.version.slice(1), release.nodeMinimum) >= 0, 'The toolchain does not satisfy the managed release');
  const work = await realpath(dirname(dirname(output)));
  // The host TS loader may use native modules. Only the plain JS preparation
  // entry point runs under the target Node, including Intel Node under Rosetta.
  const prepared = JSON.parse(execFileSync(toolchain.nodeBinary,
    ['../daemon/scripts/prepare-release-build.mjs', managedConfig, join(work, 'installations')],
    { encoding: 'utf8', timeout: 16 * 60_000, stdio: ['ignore', 'pipe', 'inherit'] }));
  const platform = release.platforms.find(target => target === prepared.platform);
  assert(platform && platform === toolchain.platform, 'Prepared runtime target differs from the verified Node architecture');
  assert.deepEqual(prepared.release, release, 'Prepared runtime release changed');
  const { directory, files, bytes } = await copyDaemonSetupInputs({
    runtimeDirectory: prepared.cwd,
    npmDirectory: toolchain.npmDirectory,
    nodeBinary: toolchain.nodeBinary,
    nodeLicense: toolchain.nodeLicense,
  }, release, platform, join(work, 'setup-files'));

  // Only the regular files already admitted by the payload assembler cross jobs.
  const paths = Object.keys(files);
  const pack = create({ cwd: directory, gzip: true, portable: true, mtime: new Date(0), noDirRecurse: true }, paths);
  await pipeline(pack, createWriteStream(output, { flags: 'wx', mode: 0o600 }));
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(output)) digest.update(chunk);
  console.log(JSON.stringify({ platform, files: paths.length, unpackedBytes: bytes, bytes: (await stat(output)).size, sha256: digest.digest('hex') }));
}

void main().catch(error => { console.error(error.message); process.exitCode = 1; });
