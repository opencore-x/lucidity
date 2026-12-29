import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkout, desktop, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { PLATFORMS } from '../daemon-archives/plan.mjs';
import { provisionHostedNode } from './hosted-node.mjs';
import { fetchManagedInput } from './managed-input.mjs';

export function runtimeReceipt(managed, toolchain, archive) {
  assert.deepEqual(managed.release.platforms, PLATFORMS, 'The managed source must declare the complete Desktop runtime matrix');
  assert(PLATFORMS.includes(toolchain.platform) && toolchain.platform === archive.platform, 'Prepared runtime target differs from its toolchain');
  return {
    schema: 1,
    managed,
    toolchain: { platform: toolchain.platform, node: toolchain.version, npm: toolchain.npmVersion, sha256: toolchain.sha256 },
    archive,
  };
}

async function main([platform, runId, artifactId, output, ...extra]) {
  assert(PLATFORMS.includes(platform) && runId && artifactId && output && isAbsolute(output) && !extra.length,
    'Usage: hosted-runtime-inputs.mjs TARGET MANAGED_RUN_ID MANAGED_ARTIFACT_ID ABS_WORK_DIRECTORY');
  const source = checkout();
  requireMain(source);
  await mkdir(output, { mode: 0o700 });
  try {
    const work = await realpath(output);
    const toolchain = await provisionHostedNode(platform, join(work, 'toolchain'));
    const managedDirectory = join(work, 'managed');
    const config = fetchManagedInput({ runId, artifactId, npmCli: toolchain.npmCli, directory: managedDirectory });
    assert.deepEqual(config.release.platforms, PLATFORMS, 'The managed source must declare the complete Desktop runtime matrix');
    const toolchainFile = join(work, 'toolchain.json');
    await writeFile(toolchainFile, JSON.stringify(toolchain), { flag: 'wx', mode: 0o600 });
    const artifact = join(work, 'artifact');
    await mkdir(artifact, { mode: 0o700 });
    const env = { ...process.env };
    delete env.GH_TOKEN;
    delete env.GITHUB_TOKEN;
    const archive = JSON.parse(execFileSync(process.execPath, [
      '--import', 'tsx', 'scripts/stage-runtime-inputs.ts',
      join(managedDirectory, 'prepare-release-build.json'), toolchainFile, join(artifact, 'inputs.tgz'),
    ], { cwd: desktop, env, encoding: 'utf8', timeout: 20 * 60_000, stdio: ['ignore', 'pipe', 'inherit'] }));
    const managed = JSON.parse(await readFile(join(managedDirectory, 'source.json'), 'utf8'));
    assert.deepEqual(checkout(), source, 'Source changed while preparing the runtime');
    requireMain(source);
    const receipt = runtimeReceipt(managed, toolchain, archive);
    await writeFile(join(artifact, 'runtime-input.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return { platform, artifact, sha256: archive.sha256 };
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
