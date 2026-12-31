import assert from 'node:assert/strict';
import { sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { positiveId, verifyInputRun } from './managed-input.mjs';
import { findArtifacts } from './runtime-artifacts.mjs';

export const distributionWorkflow = '.github/workflows/desktop-hosted-distribution.yml';
export const nativeAcceptanceWorkflow = '.github/workflows/desktop-native-acceptance.yml';
const targets = [
  ['macos-arm64', 'macos-26', 'darwin', 'arm64'],
  ['macos-x64', 'macos-26-intel', 'darwin', 'x64'],
  ['windows-x64', 'windows-latest', 'win32', 'x64'],
];
const maxProofZip = 128 * 1024;

export function requireNativeAcceptanceWorkflow(get, source) {
  let workflow;
  try { workflow = get(`contents/${nativeAcceptanceWorkflow}?ref=${source.commit}`); }
  catch (cause) { throw new Error('The exact candidate has no usable hosted native acceptance workflow', { cause }); }
  assert(workflow?.type === 'file' && /^[a-f0-9]{40}$/.test(workflow.sha),
    'The exact candidate has no usable hosted native acceptance workflow');
}

export function activationReceipt({ source, plan, artifacts, run, catalogSha256 }) {
  return { schema: 1, source, run, planSha256: sha256(JSON.stringify(plan)), catalogSha256,
    macDigest: artifacts.mac.digest, windowsDigest: artifacts.windows.digest, runtimeDigest: artifacts.runtime.digest };
}

export function readinessReceipt({ source, catalogSha256, run, attempt, job, target, platform, arch }) {
  return { schema: 1, source, catalogSha256, run, attempt, job, target, platform, arch,
    checks: { browserSignIn: true, pairedSupportedDaemon: true, cleanup: true } };
}

export function acceptanceReceipt({ source, catalogRun, catalogSha256, run, attempt, job, target, platform, arch,
  installer, installerZipDigest, releaseId, installedDaemonSeal }) {
  return { schema: 1, source, catalogRun, catalogSha256, run, attempt, job, target, platform, arch,
    installer, installerZipDigest, releaseId, installedDaemonSeal,
    checks: { freshPairedSetup: true, inPlaceUpgrade: true, profileRetained: true, daemonDataRetained: true } };
}

function completedJob(get, run, name, label, after) {
  const { jobs } = get(`actions/runs/${run.runId}/attempts/${run.attempt}/jobs?per_page=100`);
  const matches = jobs.filter(job => job.name === name);
  assert.equal(matches.length, 1, `Expected one hosted job: ${name}`);
  const [job] = matches;
  const started = Date.parse(job.started_at), finished = Date.parse(job.completed_at);
  assert(job.run_attempt === run.attempt && job.status === 'completed' && job.conclusion === 'success' &&
    job.runner_group_name === 'GitHub Actions' && job.labels?.includes(label) &&
    Number.isFinite(started) && Number.isFinite(finished) && finished >= started && started >= after,
  `Invalid hosted job or job chronology: ${name}`);
  return job;
}

async function jobProof(get, readProof, run, source, name, job, file) {
  const [artifact] = findArtifacts(get, run, source, [name], maxProofZip);
  const created = Date.parse(get(`actions/artifacts/${artifact.id}`).created_at);
  assert(created >= Date.parse(job.started_at) && created <= Date.parse(job.completed_at),
    'Evidence was created outside its hosted job');
  return { artifact, receipt: await readProof(artifact, file) };
}

function originalNativeRun(get, source, id) {
  requireNativeAcceptanceWorkflow(get, source);
  const run = verifyInputRun(get(`actions/runs/${id}`), id, source, nativeAcceptanceWorkflow);
  assert.equal(run.attempt, 1, 'Require an original Desktop native run');
  return run;
}

export async function verifyNativeReadiness({ get, readProof, source, predecessor, readinessRunId }) {
  const id = positiveId(readinessRunId);
  const run = originalNativeRun(get, source, id);
  const verified = [];
  for (const [target, label, platform, arch] of targets) {
    const job = completedJob(get, run, `Native readiness (${target})`, label, 0);
    const { artifact, receipt } = await jobProof(get, readProof, run, source,
      `desktop-native-readiness-${id}-${run.attempt}-${target}`, job, 'acceptance.json');
    assert.deepEqual(receipt, readinessReceipt({ source, catalogSha256: predecessor, run: id, attempt: run.attempt,
      job: job.id, target, platform, arch }),
    `Authenticated native readiness does not match ${target} and the reviewed predecessor`);
    verified.push(artifact);
  }
  return verified;
}

export async function verifyCatalogActivation({
  get, readProof, verifyCatalogApproval, source, plan, artifacts, catalogSha256, catalogRunId,
}) {
  assert.match(catalogSha256, /^[a-f0-9]{64}$/);
  const catalogId = positiveId(catalogRunId);
  const activation = verifyInputRun(get(`actions/runs/${catalogId}`), catalogId, source, distributionWorkflow);
  assert.equal(activation.attempt, 1, 'Require the original catalog activation attempt');
  verifyCatalogApproval(catalogId);
  const catalogJob = completedJob(get, activation, 'Sign and activate the internal catalog', 'ubuntu-latest', 0);
  const { artifact, receipt } = await jobProof(get, readProof, activation, source,
    `desktop-catalog-${catalogId}-1`, catalogJob, 'catalog.json');
  assert.deepEqual(receipt,
    activationReceipt({ source, plan, artifacts, run: catalogId, catalogSha256 }), 'Catalog receipt does not match the live catalog and staged candidate');
  return { artifact, finishedAt: Date.parse(catalogJob.completed_at) };
}

export async function verifyPostCatalogAcceptance({
  get, readProof, verifyCatalogApproval, source, plan, artifacts, clients, catalogSha256, catalogRunId, acceptanceRunId,
}) {
  const id = positiveId(acceptanceRunId);
  const acceptance = originalNativeRun(get, source, id);
  const catalogId = positiveId(catalogRunId);
  const { artifact: catalogArtifact, finishedAt: activationFinished } = await verifyCatalogActivation({
    get, readProof, verifyCatalogApproval, source, plan, artifacts, catalogSha256, catalogRunId: catalogId,
  });
  const native = [];
  for (const [target, label, platform, arch] of targets) {
    const job = completedJob(get, acceptance, `Native acceptance (${target})`, label, activationFinished + 1);
    const { artifact, receipt } = await jobProof(get, readProof, acceptance, source,
      `desktop-native-acceptance-${id}-${acceptance.attempt}-${target}`, job, 'acceptance.json');
    const client = clients.find(item => item.platform + '-' + item.arch === target);
    const installer = client?.files.find(file => /\.(dmg|exe)$/.test(file.path));
    assert(installer && client.daemonSetupSha256, `Missing verified installer for ${target}`);
    const expected = acceptanceReceipt({
      source, catalogRun: catalogId, catalogSha256, run: id, attempt: acceptance.attempt,
      job: job.id, target, platform, arch, installer,
      installerZipDigest: (platform === 'win32' ? artifacts.windows : artifacts.mac).digest,
      releaseId: client.releaseId, installedDaemonSeal: client.daemonSetupSha256,
    });
    assert.deepEqual(receipt, expected, `Native acceptance does not match ${target}, the candidate or active catalog`);
    native.push(artifact);
  }
  return { catalog: catalogArtifact, native };
}
