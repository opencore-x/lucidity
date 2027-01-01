import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { PLATFORMS } from '../daemon-archives/plan.mjs';
import { api, repository } from '../prerelease/verify.mjs';
import { zipCommand } from './archive-tools.mjs';
import { nodeDistribution } from './hosted-node.mjs';
import { runtimeReceipt } from './hosted-runtime-inputs.mjs';
import { managedArtifactName, managedWorkflow, positiveId, verifyDesktopApproval,
  verifyInputArtifact, verifyInputRun } from './managed-input.mjs';

const workflow = '.github/workflows/desktop-runtime-inputs.yml';
const maxArchiveBytes = 1024 ** 3;
export const maxArtifactBytes = maxArchiveBytes + 2 * 1024 ** 2;
const maxUnpackedBytes = 2 * 1024 ** 3;
const maxReceipt = 32 * 1024;
const sha256 = /^[a-f0-9]{64}$/;
const sha512 = /^sha512-[A-Za-z0-9+/]{86}==$/;
const artifactFiles = ['inputs.tgz', 'runtime-input.json'];

export function findArtifacts(get, run, source, names, maxBytes, headBranch = 'main') {
  const { artifacts } = get(`actions/runs/${run.runId}/artifacts?per_page=100`);
  return names.map(name => {
    const matches = artifacts.filter(item => item.name === name);
    assert.equal(matches.length, 1, `Expected one immutable artifact named ${name}`);
    const [artifact] = matches;
    verifyInputArtifact(artifact, positiveId(artifact.id), run, source, name, maxBytes, headBranch);
    return { id: artifact.id, name, digest: artifact.digest, size: artifact.size_in_bytes };
  });
}

function locateRuntimes(get, source, runId) {
  const run = verifyInputRun(get(`actions/runs/${runId}`), runId, source, workflow);
  const names = PLATFORMS.map(platform => `desktop-runtime-inputs-${runId}-${run.attempt}-${platform}`);
  const artifacts = findArtifacts(get, run, source, names, maxArtifactBytes);
  return { run, artifacts: Object.fromEntries(PLATFORMS.map((platform, i) => [platform, artifacts[i]])) };
}

async function commandToFile(exe, args, file, bytes) {
  const child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'inherit'], signal: AbortSignal.timeout(300_000), windowsHide: true });
  const completed = new Promise((done, reject) => {
    child.once('error', reject);
    child.once('close', status => status === 0 ? done() : reject(Error(`${exe} failed while reading the artifact`)));
  });
  let count = 0;
  const bounded = new Transform({ transform(chunk, _encoding, callback) {
    count += chunk.length;
    if (count > bytes) callback(Error('Artifact exceeded its recorded size'));
    else callback(null, chunk);
  } });
  const transfer = pipeline(child.stdout, bounded, createWriteStream(file, { flags: 'wx', mode: 0o600 }));
  try {
    await Promise.all([completed, transfer]);
  } catch (error) {
    child.kill();
    await Promise.allSettled([completed, transfer]);
    throw error;
  }
}

export async function fileDigest(path, algorithm, encoding, size) {
  const info = await stat(path);
  assert(info.isFile() && info.size === size, 'Artifact differs from its recorded size');
  const hash = createHash(algorithm);
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    assert(bytes <= size, 'Artifact grew while checking its digest');
    hash.update(chunk);
  }
  assert.equal(bytes, size, 'Artifact size changed while checking its digest');
  return hash.digest(encoding);
}

const downloadArtifact = (artifact, path) => commandToFile('gh', [
  'api', `repos/${repository}/actions/artifacts/${artifact.id}/zip`,
], path, artifact.size);

export async function openArtifact(artifact, zip, files, download = downloadArtifact) {
  await download(artifact, zip);
  assert.equal(`sha256:${await fileDigest(zip, 'sha256', 'hex', artifact.size)}`, artifact.digest,
    'Artifact ZIP SHA-256 differs from GitHub metadata');
  const [exe, args] = zipCommand(zip);
  const entries = execFileSync(exe, args, { encoding: 'utf8', maxBuffer: maxReceipt, timeout: 30_000 });
  const listed = entries.trimEnd().split(/\r?\n/);
  const allowed = typeof files === 'function' ? files(listed) : files;
  assert.deepEqual(listed.sort(), [...allowed].sort(), 'Unexpected files in the artifact ZIP');
  function readText(name) {
    assert(allowed.includes(name));
    const [exe, args] = zipCommand(zip, name);
    return execFileSync(exe, args, { encoding: 'utf8', maxBuffer: maxReceipt, timeout: 30_000 });
  }
  return {
    text: readText,
    json: name => JSON.parse(readText(name)),
    async extract(name, file, size) {
      assert(allowed.includes(name));
      const [exe, args] = zipCommand(zip, name);
      await commandToFile(exe, args, file, size);
    },
  };
}

function count(value, limit) {
  assert(Number.isSafeInteger(value) && value > 0 && value <= limit, 'Invalid runtime inventory size');
}

function verifyReceipt(receipt, source, platform) {
  const { managed, toolchain, archive } = receipt;
  const pin = nodeDistribution(platform);
  const release = managed?.release;
  assert(managed?.schema === 1 && managed.repository === repository && managed.workflow === managedWorkflow &&
    managed.commit === source.commit && managed.tree === source.tree && release?.version === source.daemon &&
    release.archiveUrl === `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${source.daemon}.tgz` &&
    release.runtimeArchives === undefined && sha512.test(release.integrity), 'Runtime refers to a different managed source');
  count(release.bytes, 512 * 1024 ** 2);
  assert(toolchain?.platform === platform && toolchain.node === pin.version && toolchain.sha256 === pin.sha256 &&
    /^\d+\.\d+\.\d+$/.test(toolchain.npm) && archive?.platform === platform && sha256.test(archive.sha256),
  'Runtime archive and pinned toolchain must match the expected platform');
  assert.deepEqual(Object.keys(archive).sort(), ['bytes', 'files', 'platform', 'sha256', 'unpackedBytes'], 'Unexpected archive receipt fields');
  count(archive.files, 20_000);
  count(archive.unpackedBytes, maxUnpackedBytes);
  count(archive.bytes, maxArchiveBytes);
  assert.deepEqual(receipt, runtimeReceipt(managed, { ...pin, npmVersion: toolchain.npm }, archive), 'Unexpected runtime receipt metadata');
}

async function fetchRuntime(artifact, platform, source, directory, download) {
  const zip = join(directory, `${platform}.zip`);
  const input = join(directory, `${platform}.tgz`);
  try {
    const reader = await openArtifact(artifact, zip, artifactFiles, download);
    const receipt = reader.json('runtime-input.json');
    verifyReceipt(receipt, source, platform);
    await reader.extract('inputs.tgz', input, receipt.archive.bytes);
    assert.equal(await fileDigest(input, 'sha256', 'hex', receipt.archive.bytes), receipt.archive.sha256,
      'Runtime input tarball SHA-256 differs from its receipt');
    return { input, receipt };
  } finally { await rm(zip, { force: true }); }
}

function verifyManagedRun(get, source, managed, checkApproval) {
  verifyDesktopApproval(source, positiveId(managed.prereleaseRunId), checkApproval);
  const run = verifyInputRun(get(`actions/runs/${positiveId(managed.runId)}`), managed.runId, source);
  assert.equal(run.attempt, managed.attempt, 'Managed archive attempt has changed');
  const [artifact] = findArtifacts(get, run, source, [managedArtifactName(run.runId, run.attempt)], 514 * 1024 ** 2);
  return artifact;
}

export async function preflightRuntimeInputs(runId, directory, { get = api, download, checkApproval,
  readCheckout = checkout, checkMain = requireMain } = {}) {
  const source = readCheckout();
  checkMain(source);
  const { run, artifacts } = locateRuntimes(get, source, positiveId(runId));
  const scratch = await mkdtemp(join(directory, '.runtime-preflight-'));
  try {
    let managed;
    for (const platform of PLATFORMS) {
      const { input, receipt } = await fetchRuntime(artifacts[platform], platform, source, scratch, download);
      if (!managed) managed = receipt.managed;
      else assert.deepEqual(receipt.managed, managed, 'The runtime matrix does not share one managed source');
      await rm(input);
    }
    const managedArtifact = verifyManagedRun(get, source, managed, checkApproval);
    assert.deepEqual(readCheckout(), source, 'Source changed while checking the runtime matrix');
    checkMain(source);
    return { source, run, artifacts, managed, managedArtifact };
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

export async function fetchVerifiedRuntime(plan, platform, directory, { get = api, download, checkApproval,
  readCheckout = checkout, checkMain = requireMain } = {}) {
  assert(PLATFORMS.includes(platform), 'Unexpected runtime target');
  const source = readCheckout();
  checkMain(source);
  assert.deepEqual(source, plan.source, 'Runtime plan does not match the checkout');
  const { run, artifacts } = locateRuntimes(get, source, positiveId(plan.run.runId));
  assert.deepEqual({ run, artifacts }, { run: plan.run, artifacts: plan.artifacts }, 'Runtime plan has changed since preflight');
  assert.deepEqual(verifyManagedRun(get, source, plan.managed, checkApproval), plan.managedArtifact, 'Managed artifact has changed since preflight');
  await mkdir(directory, { mode: 0o700 });
  try {
    const result = await fetchRuntime(artifacts[platform], platform, source, directory, download);
    assert.deepEqual(result.receipt.managed, plan.managed, 'Runtime input does not match the verified matrix');
    return result;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [run, directory, ...extra] = process.argv.slice(2);
    assert(run && directory && isAbsolute(directory) && !extra.length, 'Usage: runtime-artifacts.mjs RUN_ID ABS_SCRATCH_DIRECTORY');
    assert((await stat(directory)).isDirectory());
    console.log(JSON.stringify(await preflightRuntimeInputs(run, directory)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
