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

async function nativeProof({ get, readProof, run, source, artifactPrefix, target, job }) {
  const [artifact] = findArtifacts(get, run, source,
    [`${artifactPrefix}-${run.runId}-${run.attempt}-${target}`], maxProofZip);
  const created = Date.parse(get(`actions/artifacts/${artifact.id}`).created_at);
  assert(created >= Date.parse(job.started_at) && created <= Date.parse(job.completed_at),
    'Native evidence was created outside its hosted job');
  return { artifact, receipt: await readProof(artifact, 'acceptance.json') };
}

export async function verifyNativeReadiness({ get, readProof, source, predecessor, readinessRunId }) {
  requireNativeAcceptanceWorkflow(get, source);
  const id = positiveId(readinessRunId);
  const run = verifyInputRun(get(`actions/runs/${id}`), id, source, nativeAcceptanceWorkflow);
  const verified = [];
  for (const [target, label, platform, arch] of targets) {
    const job = completedJob(get, run, `Native readiness (${target})`, label, 0);
    const { artifact, receipt } = await nativeProof({ get, readProof, run, source, artifactPrefix: 'desktop-native-readiness', target, job });
    assert.deepEqual(receipt, { schema: 1, source, catalogSha256: predecessor, run: id, attempt: run.attempt,
      job: job.id, target, platform, arch, checks: { browserSignIn: true, pairedSupportedDaemon: true, cleanup: true } },
    `Authenticated native readiness does not match ${target} and the reviewed predecessor`);
    verified.push(artifact);
  }
  return verified;
}

// Read only immutable artifacts from the exact trusted runs. The caller supplies
// the ZIP reader and checks the owner approval on the original activation run.
export async function verifyPostCatalogAcceptance({
  get, readProof, verifyCatalogApproval, source, plan, artifacts, clients, catalogSha256, catalogRunId, acceptanceRunId,
}) {
  assert.match(catalogSha256, /^[a-f0-9]{64}$/);
  requireNativeAcceptanceWorkflow(get, source);
  const catalogId = positiveId(catalogRunId);
  const activation = verifyInputRun(get(`actions/runs/${catalogId}`), catalogId, source, distributionWorkflow);
  assert.equal(activation.attempt, 1, 'Require the original catalog activation attempt');
  verifyCatalogApproval(catalogId);
  const catalogJob = completedJob(get, activation, 'Sign and activate the internal catalog', 'ubuntu-latest', 0);
  const [catalogArtifact] = findArtifacts(get, activation, source, [`desktop-catalog-${catalogId}-1`], maxProofZip);
  assert.deepEqual(await readProof(catalogArtifact, 'catalog.json'),
    activationReceipt({ source, plan, artifacts, run: catalogId, catalogSha256 }), 'Catalog receipt does not match the live catalog and staged candidate');

  const id = positiveId(acceptanceRunId);
  const acceptance = verifyInputRun(get(`actions/runs/${id}`), id, source, nativeAcceptanceWorkflow);
  const activationFinished = Date.parse(catalogJob.completed_at);
  const native = [];
  for (const [target, label, platform, arch] of targets) {
    const job = completedJob(get, acceptance, `Native acceptance (${target})`, label, activationFinished + 1);
    const { artifact, receipt } = await nativeProof({ get, readProof, run: acceptance, source, artifactPrefix: 'desktop-native-acceptance', target, job });
    const client = clients.find(item => item.platform + '-' + item.arch === target);
    const installer = client?.files.find(file => /\.(dmg|exe)$/.test(file.path));
    assert(installer && client.daemonSetupSha256, `Missing verified installer for ${target}`);
    const expected = {
      schema: 1, source, catalogRun: catalogId, catalogSha256, run: id, attempt: acceptance.attempt,
      job: job.id, target, platform, arch, installer,
      installerZipDigest: (platform === 'win32' ? artifacts.windows : artifacts.mac).digest,
      releaseId: client.releaseId, installedDaemonSeal: client.daemonSetupSha256,
      checks: { freshPairedSetup: true, inPlaceUpgrade: true, profileRetained: true, daemonDataRetained: true },
    };
    assert.deepEqual(receipt, expected, `Native acceptance does not match ${target}, the candidate or active catalog`);
    native.push(artifact);
  }
  return { catalog: catalogArtifact, native };
}
