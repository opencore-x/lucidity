import assert from 'node:assert/strict';
import { sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { positiveId, verifyInputRun } from './managed-input.mjs';
import { findArtifacts } from './runtime-artifacts.mjs';

export const distributionWorkflow = '.github/workflows/desktop-hosted-distribution.yml';
export const nativeAcceptanceWorkflow = '.github/workflows/desktop-native-acceptance.yml';
export const nativeTargets = [
  ['macos-arm64', 'macos-26', 'darwin', 'arm64'],
  ['macos-x64', 'macos-26-intel', 'darwin', 'x64'],
  ['windows-x64', 'windows-latest', 'win32', 'x64'],
];
const maxProofZip = 128 * 1024;
const digest = /^[a-f0-9]{64}$/;
export const nativeEnvironment = target => `desktop-native-${target}`;

export function nativeIdentity({ user, account }) {
  return { clerkSha256: sha256(user), accountSha256: sha256(account) };
}

function checkIdentity(identity) {
  assert(digest.test(identity?.clerkSha256 ?? '') && digest.test(identity?.accountSha256 ?? ''),
    'Require the observed disposable identity');
  return { clerkSha256: identity.clerkSha256, accountSha256: identity.accountSha256 };
}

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

export function readinessReceipt({ source, catalogSha256, run, attempt, job, target, platform, arch, identity, windowsBaseline }) {
  return { schema: 2, source, catalogSha256, run, attempt, job, target, platform, arch, identity: checkIdentity(identity),
    ...(windowsBaseline && { windowsBaseline }),
    checks: { browserSignIn: true, pairedSupportedDaemon: true, cleanup: true } };
}

export function observationName({ run, attempt, target }, scenario) {
  assert(scenario === 'fresh' || scenario === 'upgrade');
  return `desktop-native-observation-${run}-${attempt}-${target}-${scenario}`;
}

export function nativeObservation({ source, inputs, context, candidate, identity, windowsBaseline, fresh }, scenario) {
  assert(scenario === 'fresh' || scenario === 'upgrade');
  assert(Boolean(fresh) === (scenario === 'upgrade'), 'Upgrade must bind the verified fresh observation');
  const { run, attempt, job, target, platform, arch } = context;
  assert(Boolean(windowsBaseline) === (platform === 'win32' && scenario === 'upgrade'),
    'Only Windows upgrade observations bind the reviewed baseline');
  const { installer, installerZipDigest, releaseId, daemonSetupSha256 } = candidate;
  assert.match(daemonSetupSha256, digest, 'Require the staged daemon setup seal');
  const observed = scenario === 'fresh' ? { freshPairedSetup: true }
    : { inPlaceUpgrade: true, profileRetained: true, daemonDataRetained: true };
  return {
    schema: 2, source, catalogRun: inputs.catalogRun, catalogSha256: inputs.catalogSha256,
    planSha256: sha256(JSON.stringify(inputs.plan)), run, attempt, job, target, platform, arch,
    identity: checkIdentity(identity), installer, installerZipDigest, releaseId, installedDaemonSeal: daemonSetupSha256, scenario,
    ...(windowsBaseline && { windowsBaseline }), ...(fresh && { fresh }),
    checks: { ...observed, cleanup: true },
  };
}

const attemptJobs = (get, run) => get(`actions/runs/${run.runId}/attempts/${run.attempt}/jobs?per_page=100`).jobs;

function completedJob(jobs, attempt, name, label, after) {
  const matches = jobs.filter(job => job.name === name);
  assert.equal(matches.length, 1, `Expected one hosted job: ${name}`);
  const [job] = matches;
  const started = Date.parse(job.started_at), finished = Date.parse(job.completed_at);
  assert(job.run_attempt === attempt && job.status === 'completed' && job.conclusion === 'success' &&
    job.runner_group_name === 'GitHub Actions' && job.labels?.includes(label) &&
    Number.isFinite(started) && Number.isFinite(finished) && finished >= started && started >= after,
  `Invalid hosted job or job chronology: ${name}`);
  return job;
}

async function jobProof(get, readProof, run, source, name, interval, file) {
  const [artifact] = findArtifacts(get, run, source, [name], maxProofZip);
  const created = Date.parse(get(`actions/artifacts/${artifact.id}`).created_at);
  assert(created >= Date.parse(interval.started_at) && created <= Date.parse(interval.completed_at),
    'Evidence was created outside its hosted job');
  return { artifact, receipt: await readProof(artifact, file) };
}

function originalNativeRun(get, source, id) {
  requireNativeAcceptanceWorkflow(get, source);
  const run = verifyInputRun(get(`actions/runs/${id}`), id, source, nativeAcceptanceWorkflow);
  assert.equal(run.attempt, 1, 'Require an original Desktop native run');
  return run;
}

async function verifyReadinessJob({ get, readProof, source, predecessor, verifyBaseline, verifyNativeApproval, before }, run,
  [target, label, platform, arch]) {
  const id = run.runId;
  const job = completedJob(attemptJobs(get, run), run.attempt, `Native readiness (${target})`, label, 0);
  const finished = Date.parse(job.completed_at);
  if (before !== undefined) assert(finished < before, 'Native readiness must finish before catalog activation');
  const { artifact, receipt } = await jobProof(get, readProof, run, source,
    `desktop-native-readiness-${id}-${run.attempt}-${target}`, job, 'acceptance.json');
  verifyNativeApproval(id, target);
  const identity = checkIdentity(receipt?.identity);
  let baseline;
  if (platform === 'win32') {
    baseline = await verifyBaseline(positiveId(receipt.windowsBaseline?.run), Date.parse(job.started_at));
    assert(baseline?.reference, 'Require the verified Windows baseline bound to readiness');
  }
  assert.deepEqual(receipt, readinessReceipt({ source, catalogSha256: predecessor, run: id, attempt: run.attempt,
    job: positiveId(job.id), target, platform, arch, identity, windowsBaseline: baseline?.reference }),
  `Authenticated native readiness does not match ${target} and the reviewed predecessor`);
  return { artifact, baseline, identity };
}

export function verifyTargetReadiness(input, target) {
  const run = originalNativeRun(input.get, input.source, positiveId(input.readinessRunId));
  const platform = nativeTargets.find(([name]) => name === target);
  assert(platform, 'Unknown native readiness target');
  return verifyReadinessJob(input, run, platform);
}

async function verifiedReadiness(input) {
  const run = originalNativeRun(input.get, input.source, positiveId(input.readinessRunId));
  const verified = new Map();
  const clerk = new Set(), accounts = new Set(), artifacts = new Set();
  for (const platform of nativeTargets) {
    const result = await verifyReadinessJob(input, run, platform);
    const { clerkSha256, accountSha256 } = result.identity;
    assert(!clerk.has(clerkSha256) && !accounts.has(accountSha256) && !artifacts.has(result.artifact.id),
      'Require separate disposable identities and readiness artifacts for every target');
    clerk.add(clerkSha256);
    accounts.add(accountSha256);
    artifacts.add(result.artifact.id);
    verified.set(platform[0], result);
  }
  return verified;
}

export async function verifyNativeReadiness(input) {
  return [...(await verifiedReadiness(input)).values()].map(({ artifact }) => artifact);
}

export async function verifyCatalogActivation({
  get, readProof, verifyCatalogApproval, source, plan, artifacts, catalogSha256, catalogRunId,
}) {
  assert.match(catalogSha256, /^[a-f0-9]{64}$/);
  const catalogId = positiveId(catalogRunId);
  const activation = verifyInputRun(get(`actions/runs/${catalogId}`), catalogId, source, distributionWorkflow);
  assert.equal(activation.attempt, 1, 'Require the original catalog activation attempt');
  verifyCatalogApproval(catalogId);
  const catalogJob = completedJob(attemptJobs(get, activation), activation.attempt, 'Sign and activate the internal catalog', 'ubuntu-latest', 0);
  const { artifact, receipt } = await jobProof(get, readProof, activation, source,
    `desktop-catalog-${catalogId}-1`, catalogJob, 'catalog.json');
  assert.deepEqual(receipt,
    activationReceipt({ source, plan, artifacts, run: catalogId, catalogSha256 }), 'Catalog receipt does not match the live catalog and staged candidate');
  return { artifact, startedAt: Date.parse(catalogJob.started_at), finishedAt: Date.parse(catalogJob.completed_at) };
}

function completedStep(job, name) {
  const matches = (job.steps ?? []).filter(step => step.name === name);
  assert.equal(matches.length, 1, `Expected one ${name} step`);
  const [step] = matches;
  const start = Date.parse(step.started_at), end = Date.parse(step.completed_at);
  assert(step.status === 'completed' && step.conclusion === 'success' &&
    Number.isFinite(start) && Number.isFinite(end) && start <= end, `Require successful ${name}`);
  return { step, start, end, number: positiveId(step.number) };
}

function freshReference(run, artifact) {
  return { run: run.runId, id: artifact.id, digest: artifact.digest };
}

function observationJob(jobs, run, scenario, target, label, after) {
  return completedJob(jobs, run.attempt, `Native observation (${target}, ${scenario})`, label, after + 1);
}

async function verifyObservation({ get, readProof, source, inputs, candidate, identity, verifyNativeApproval,
  target, windowsBaseline, fresh }, run, scenario, job) {
  const platformInfo = nativeTargets.find(([name]) => name === target);
  assert(platformInfo, 'Unknown native observation target');
  const [, , platform, arch] = platformInfo;
  const end = Date.parse(job.completed_at);
  verifyNativeApproval(run.runId, target);

  const observed = completedStep(job, 'Observe real Desktop pairing and clean up');
  const upload = completedStep(job, 'Upload the completed native observation');
  assert(observed.number < upload.number && Date.parse(job.started_at) <= observed.start &&
    observed.end <= upload.start && upload.end <= end, 'Observation upload must follow the real observation and cleanup');
  const context = { run: run.runId, attempt: run.attempt, job: positiveId(job.id), target, platform, arch };
  const { artifact, receipt } = await jobProof(get, readProof, run, source, observationName(context, scenario),
    upload.step, 'observation.json');
  assert.deepEqual(receipt, nativeObservation({ source, inputs, context, candidate, identity, windowsBaseline, fresh }, scenario),
    `The ${scenario} observation differs from the approved candidate, catalog, identity or completed checks`);
  return { artifact, end, job: context.job };
}

export async function verifyFreshObservation(input, runId) {
  const run = originalNativeRun(input.get, input.source, positiveId(runId));
  assert(Number.isFinite(input.before), 'Require the upgrade job start time');
  const jobs = attemptJobs(input.get, run);
  const completed = nativeTargets.map(([target, label]) => observationJob(jobs, run, 'fresh', target, label, input.after));
  assert(new Set(completed.map(job => positiveId(job.id))).size === nativeTargets.length &&
    completed.every(job => Date.parse(job.completed_at) < input.before),
    'All three distinct fresh observations must finish before upgrade starts');
  const targetIndex = nativeTargets.findIndex(([target]) => target === input.target);
  assert(targetIndex !== -1, 'Unknown native observation target');
  const { artifact } = await verifyObservation(input, run, 'fresh', completed[targetIndex]);
  return freshReference(run, artifact);
}

export async function verifyPostCatalogAcceptance({
  get, readProof, verifyCatalogApproval, source, plan, artifacts, clients, catalogSha256, catalogRunId,
  freshRunId, upgradeRunId, verifyBaseline, verifyNativeApproval,
}) {
  const catalogId = positiveId(catalogRunId);
  const fresh = originalNativeRun(get, source, positiveId(freshRunId));
  const upgrade = originalNativeRun(get, source, positiveId(upgradeRunId));
  assert(new Set([catalogId, positiveId(plan.nativeReadinessRun), fresh.runId, upgrade.runId]).size === 4,
    'Require separate completed readiness, activation, fresh and upgrade runs');
  const { artifact: catalogArtifact, startedAt: activationStarted, finishedAt: activationFinished } = await verifyCatalogActivation({
    get, readProof, verifyCatalogApproval, source, plan, artifacts, catalogSha256, catalogRunId: catalogId,
  });
  const readiness = await verifiedReadiness({ get, readProof, source, predecessor: plan.previousSha256,
    readinessRunId: plan.nativeReadinessRun, verifyBaseline, verifyNativeApproval, before: activationStarted });
  const native = [];
  const used = new Set([catalogArtifact.id, ...[...readiness.values()].map(({ artifact }) => artifact.id)]);
  const jobs = new Set();
  const candidates = nativeTargets.map(([target, label, platform]) => {
    const client = clients.find(item => item.platform + '-' + item.arch === target);
    const files = client?.files.filter(file => file.path.endsWith(platform === 'win32' ? '.exe' : '.dmg'));
    assert(files?.length === 1 && client.daemonSetupSha256, `Missing verified installer for ${target}`);
    const candidate = { installer: files[0], installerZipDigest: (platform === 'win32' ? artifacts.windows : artifacts.mac).digest,
      releaseId: client.releaseId, daemonSetupSha256: client.daemonSetupSha256 };
    return { target, label, candidate, ...readiness.get(target) };
  });
  function remember({ artifact, job }) {
    assert(!used.has(artifact.id) && !jobs.has(job), 'A native job or artifact was reused');
    used.add(artifact.id);
    jobs.add(job);
    native.push(artifact);
  }

  const input = { get, readProof, source, inputs: { plan, catalogRun: catalogId, catalogSha256 }, verifyNativeApproval };
  const freshProofs = new Map();
  const freshJobs = attemptJobs(get, fresh);
  for (const { target, label, candidate, identity } of candidates) {
    const job = observationJob(freshJobs, fresh, 'fresh', target, label, activationFinished);
    const result = await verifyObservation({ ...input, target, candidate, identity }, fresh, 'fresh', job);
    remember(result);
    freshProofs.set(target, result);
  }
  const after = Math.max(...[...freshProofs.values()].map(proof => proof.end));
  const upgradeJobs = attemptJobs(get, upgrade);
  for (const { target, label, candidate, identity, baseline } of candidates) {
    const job = observationJob(upgradeJobs, upgrade, 'upgrade', target, label, after);
    const freshProof = freshReference(fresh, freshProofs.get(target).artifact);
    remember(await verifyObservation({ ...input, target, candidate, identity,
      windowsBaseline: baseline?.reference, fresh: freshProof }, upgrade, 'upgrade', job));
  }
  return { catalog: catalogArtifact, readiness: [...readiness.values()].map(({ artifact }) => artifact), native };
}
