import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approval, checkout, json, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { PLATFORMS } from '../daemon-archives/plan.mjs';
import { api, findApproval, repository, root } from '../prerelease/verify.mjs';
import { archiveTar, zipCommand } from './archive-tools.mjs';

export const managedWorkflow = '.github/workflows/desktop-managed-input.yml';
const ref = 'refs/heads/main';
const packageName = '@opencorelabs/lucidity';
const archiveName = 'managed.tgz';
const receiptName = 'source.json';
const maxArchive = 512 * 1024 ** 2;
const maxReceipt = 16 * 1024;
const maxZip = maxArchive + 2 * 1024 ** 2;
const version = '(?:0|[1-9]\\d{0,8})';
const stableVersion = new RegExp(`^${version}\\.${version}\\.${version}$`);
const hash = (algorithm, bytes, encoding) => createHash(algorithm).update(bytes).digest(encoding);
export const managedArtifactName = (runId, attempt) => `desktop-managed-input-${runId}-${attempt}`;
const lookupApproval = (expected, runId) => findApproval({ ...expected, kind: 'desktop' }, { runId: String(runId) });

export function positiveId(value) {
  assert.match(String(value), /^[1-9]\d*$/, 'Expected a numeric GitHub ID or attempt');
  const id = Number(value);
  assert(Number.isSafeInteger(id), 'GitHub ID is out of range');
  return id;
}

function archiveIdentity(file) {
  const stat = lstatSync(file);
  assert(stat.isFile() && stat.size > 0 && stat.size <= maxArchive, 'Invalid managed archive file or size');
  const bytes = readFileSync(file);
  assert.equal(bytes.length, stat.size, 'Managed archive size changed');
  return { bytes: bytes.length, integrity: `sha512-${hash('sha512', bytes, 'base64')}` };
}

function releaseFor(archive, source, platforms = PLATFORMS) {
  const pkg = JSON.parse(execFileSync(archiveTar, ['-xOf', archive, 'package/package.json'], {
    encoding: 'utf8', maxBuffer: maxReceipt, timeout: 30_000,
  }));
  assert.equal(pkg.name, packageName, 'Unexpected managed package name');
  assert.equal(pkg.version, source.daemon, 'Unexpected managed package version');
  const minimum = /^>=(.+)$/.exec(pkg.engines?.node ?? '')?.[1];
  assert.match(minimum ?? '', stableVersion, 'Expected a stable Node minimum in the managed package');
  const { protocol, stateEpoch } = pkg.lucidityUpdate ?? {};
  assert(protocol === 1 && Number.isSafeInteger(stateEpoch) && stateEpoch >= 0, 'Expected the managed update contract');
  return {
    version: source.daemon, archiveUrl: `https://registry.npmjs.org/${packageName}/-/lucidity-${source.daemon}.tgz`,
    ...archiveIdentity(archive), platforms: [...platforms], nodeMinimum: minimum, updateProtocol: protocol, stateEpoch,
  };
}

export function producerIdentity(source, env) {
  assert(env.GITHUB_REPOSITORY === repository && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF === ref && env.GITHUB_SHA === source.commit && env.GITHUB_WORKFLOW_SHA === source.commit &&
    env.GITHUB_WORKFLOW_REF === `${repository}/${managedWorkflow}@${ref}`, 'Stage inputs in the repository Desktop managed-input workflow on main');
  return { runId: positiveId(env.GITHUB_RUN_ID), attempt: positiveId(env.GITHUB_RUN_ATTEMPT) };
}

function receiptFor(source, run, prereleaseRunId, release) {
  return { schema: 1, repository, workflow: managedWorkflow, commit: source.commit, tree: source.tree,
    runId: run.runId, attempt: run.attempt, prereleaseRunId, release };
}

function writeStage(directory, archive, files) {
  mkdirSync(directory, { mode: 0o700 });
  try {
    copyFileSync(archive, join(directory, archiveName), constants.COPYFILE_EXCL);
    for (const [name, content] of Object.entries(files))
      writeFileSync(join(directory, name), JSON.stringify(content, null, 2) + '\n', { flag: 'wx' });
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

export function inspectManagedPack(source, packed, platforms) {
  assert.match(source.daemon, stableVersion);
  const filename = `opencorelabs-lucidity-${source.daemon}.tgz`;
  const report = json(join(packed, 'pack-report.json'));
  assert.deepEqual(report.source, { commit: source.commit, tree: source.tree, dirty: false }, 'Pack report is from different source');
  assert(report.name === packageName && report.version === source.daemon && report.filename === filename, 'Unexpected managed pack report');
  const archive = join(packed, filename);
  const release = releaseFor(archive, source, platforms);
  assert(report.size === release.bytes && report.integrity === release.integrity, 'Archive differs from its pack report');
  return { archive, release };
}

export function stageManagedInput({ source, run, prereleaseRunId, packed, directory }) {
  const { archive, release } = inspectManagedPack(source, packed);
  const receipt = receiptFor(source, run, prereleaseRunId, release);
  writeStage(directory, archive, { [receiptName]: receipt });
  return receipt;
}

export function verifyInputRun(run, runId, source, workflow = managedWorkflow) {
  assert(run.id === runId && run.path === workflow && run.event === 'workflow_dispatch' &&
    run.status === 'completed' && run.conclusion === 'success' && run.head_branch === 'main' &&
    run.head_sha === source.commit && run.repository?.full_name === repository &&
    run.head_repository?.full_name === repository && run.repository.id === run.head_repository.id,
  'Expected a successful managed-input workflow or runtime-input workflow on this exact main commit');
  return { runId, attempt: positiveId(run.run_attempt), repositoryId: positiveId(run.repository.id) };
}

export function verifyInputArtifact(artifact, artifactId, run, source, name = managedArtifactName(run.runId, run.attempt),
  maxBytes = maxZip, headBranch = 'main') {
  const owner = artifact.workflow_run;
  assert(artifact.id === artifactId && artifact.name === name &&
    artifact.expired === false && owner?.id === run.runId && owner?.head_sha === source.commit &&
    owner?.head_branch === headBranch && owner?.repository_id === run.repositoryId && owner?.head_repository_id === run.repositoryId,
  'Artifact belongs to another workflow run, attempt or source');
  assert.match(artifact.digest ?? '', /^sha256:[a-f0-9]{64}$/, 'Missing immutable artifact digest');
  assert(Number.isSafeInteger(artifact.size_in_bytes) && artifact.size_in_bytes > 0 && artifact.size_in_bytes <= maxBytes, 'Invalid artifact ZIP size');
}

export function findArtifacts(get, run, source, names, maxBytes, headBranch = 'main', { requireComplete = false } = {}) {
  const { artifacts, total_count } = get(`actions/runs/${run.runId}/artifacts?per_page=100`);
  assert(Array.isArray(artifacts) && (!requireComplete || total_count === artifacts.length), 'Incomplete workflow artifact listing');
  return names.map(name => {
    const matches = artifacts.filter(item => item.name === name);
    assert.equal(matches.length, 1, `Expected one immutable artifact named ${name}`);
    const [artifact] = matches;
    verifyInputArtifact(artifact, positiveId(artifact.id), run, source, name, maxBytes, headBranch);
    return { id: artifact.id, name, digest: artifact.digest, size: artifact.size_in_bytes };
  });
}

export function verifyDesktopApproval(source, prereleaseRunId, checkApproval = approval) {
  assert.equal(checkApproval(source, expected => lookupApproval(expected, prereleaseRunId)), prereleaseRunId,
    'Desktop approval differs from the staged input');
}

const artifactZip = (id, byteLimit) => execFileSync('gh',
  ['api', `repos/${repository}/actions/artifacts/${id}/zip`],
  { maxBuffer: byteLimit, timeout: 120_000, stdio: ['ignore', 'pipe', 'inherit'] });

function zipEntry(zip, name, maxBuffer) {
  const [exe, args] = zipCommand(zip, name);
  return execFileSync(exe, args, { maxBuffer, timeout: 120_000 });
}

export function fetchManagedInput({ runId, artifactId, npmCli, directory }, {
  get = api, download = artifactZip, readCheckout = checkout, checkMain = requireMain, checkApproval = approval,
} = {}) {
  runId = positiveId(runId);
  assert(isAbsolute(npmCli) && lstatSync(npmCli).isFile(), 'Supply the absolute npm CLI from the target Node distribution');
  assert(isAbsolute(directory), 'Supply an absolute output directory');
  const source = readCheckout();
  checkMain(source);
  const run = verifyInputRun(get(`actions/runs/${runId}`), runId, source);
  let artifact;
  if (artifactId === undefined) {
    [artifact] = findArtifacts(get, run, source, [managedArtifactName(runId, run.attempt)], maxZip, 'main', { requireComplete: true });
  } else {
    artifactId = positiveId(artifactId);
    const metadata = get(`actions/artifacts/${artifactId}`);
    verifyInputArtifact(metadata, artifactId, run, source);
    artifact = { id: artifactId, size: metadata.size_in_bytes, digest: metadata.digest };
  }
  const bundle = download(artifact.id, artifact.size);
  assert(bundle.length === artifact.size && `sha256:${hash('sha256', bundle, 'hex')}` === artifact.digest,
    'Artifact ZIP differs from GitHub metadata');
  const staging = mkdtempSync(join(tmpdir(), 'lucidity-managed-input-'));
  try {
    const zip = join(staging, 'input.zip');
    writeFileSync(zip, bundle, { flag: 'wx' });
    const listing = zipEntry(zip, undefined, maxReceipt).toString();
    assert.deepEqual(listing.trimEnd().split(/\r?\n/).sort(), [archiveName, receiptName].sort(), 'Unexpected files in the input artifact');
    const receipt = JSON.parse(zipEntry(zip, receiptName, maxReceipt).toString());
    const prereleaseRunId = positiveId(receipt.prereleaseRunId);
    verifyDesktopApproval(source, prereleaseRunId, checkApproval);
    const archive = join(staging, archiveName);
    const limit = receipt.release?.bytes;
    assert(Number.isSafeInteger(limit) && limit > 0 && limit <= maxArchive, 'Invalid archive size in receipt');
    writeFileSync(archive, zipEntry(zip, archiveName, limit), { flag: 'wx' });
    const release = releaseFor(archive, source);
    assert.deepEqual(receipt, receiptFor(source, run, prereleaseRunId, release), 'Staged receipt differs from the verified archive or source');
    assert.deepEqual(readCheckout(), source, 'Source changed while fetching the managed input');
    checkMain(source);
    const config = { archive: join(directory, archiveName), release, npmCli };
    writeStage(directory, archive, { [receiptName]: receipt, 'prepare-release-build.json': config });
    return config;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function main([mode, ...args]) {
  if (mode === 'fetch' && args.length === 4) {
    const [runId, artifactId, npmCli, directory] = args;
    return fetchManagedInput({ runId, artifactId, npmCli, directory });
  }
  if ((mode === 'preflight' && !args.length) || (mode === 'stage' && args.length === 1 && isAbsolute(args[0]))) {
    const source = checkout();
    const run = producerIdentity(source, process.env);
    const prereleaseRunId = positiveId(process.env.PRERELEASE_RUN_ID);
    requireMain(source);
    verifyDesktopApproval(source, prereleaseRunId);
    if (mode === 'preflight') return { source, ...run, prereleaseRunId };
    return stageManagedInput({ source, run, prereleaseRunId, packed: join(root, 'dist/npm-managed'), directory: args[0] });
  }
  throw Error('Usage: managed-input.mjs preflight | stage ABS_OUTPUT | fetch RUN_ID ARTIFACT_ID ABS_NPM_CLI ABS_OUTPUT');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
