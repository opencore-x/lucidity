import assert from 'node:assert/strict';
import { sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { requireOwnerApproval } from './hosted-distribution.mjs';
import { positiveId } from './managed-input.mjs';
import { nativeTargets } from './native-acceptance.mjs';
import { findArtifacts } from './runtime-artifacts.mjs';

const scenarios = ['fresh', 'upgrade'];
const maxObservationZip = 128 * 1024;

export function observationName({ run, attempt, target }, scenario) {
  assert(scenarios.includes(scenario), 'Expected a fresh or upgrade observation');
  return `desktop-native-observation-${run}-${attempt}-${target}-${scenario}`;
}

export function nativeObservation({ source, inputs, context, candidate, windowsBaseline }, scenario) {
  assert(scenarios.includes(scenario), 'Expected a fresh or upgrade observation');
  const { run, attempt, job, target, platform, arch } = context;
  assert(Boolean(windowsBaseline) === (platform === 'win32' && scenario === 'upgrade'),
    'Only Windows upgrade observations bind the reviewed baseline');
  const { installer, installerZipDigest, releaseId, daemonSetupSha256 } = candidate;
  assert.match(daemonSetupSha256, /^[a-f0-9]{64}$/, 'Require the staged daemon setup seal');
  const observed = scenario === 'fresh' ? { freshPairedSetup: true }
    : { inPlaceUpgrade: true, profileRetained: true, daemonDataRetained: true };
  return {
    schema: 1, source, catalogRun: inputs.catalogRun, catalogSha256: inputs.catalogSha256,
    planSha256: sha256(JSON.stringify(inputs.plan)), run, attempt, job, target, platform, arch,
    installer, installerZipDigest, releaseId, installedDaemonSeal: daemonSetupSha256, scenario,
    ...(windowsBaseline && { windowsBaseline }),
    checks: { ...observed, cleanup: true },
  };
}

function completedInterval(item, label) {
  const start = Date.parse(item?.started_at), end = Date.parse(item?.completed_at);
  assert(item?.status === 'completed' && item?.conclusion === 'success' &&
    Number.isFinite(start) && Number.isFinite(end) && start <= end, `Require successful ${label}`);
  return { start, end };
}

function completedStep(job, name) {
  const matches = (job.steps ?? []).filter(step => step.name === name);
  assert.equal(matches.length, 1, `Expected one ${name} step`);
  return { ...completedInterval(matches[0], name), number: positiveId(matches[0].number) };
}

export async function verifyNativeObservations({ get, readObservation, source, inputs, context, candidate, releaseOwner,
  activationFinished, windowsBaseline }) {
  const { run, attempt, job, target, platform, arch, repositoryId, startedAt } = context;
  const runner = nativeTargets.find(([name, , os, cpu]) => name === target && os === platform && cpu === arch)?.[1];
  assert(attempt === 1 && runner && Number.isFinite(startedAt) && Number.isFinite(activationFinished),
    'Use the original hosted native aggregation job');
  assert(Boolean(windowsBaseline) === (platform === 'win32'), 'Require the reviewed baseline for Windows aggregation');
  const { jobs } = get(`actions/runs/${run}/attempts/${attempt}/jobs?per_page=100`);
  const usedJobs = new Set([job]);
  const usedArtifacts = new Set();
  for (const scenario of scenarios) {
    const matches = jobs.filter(item => item.name === `Native observation (${target}, ${scenario})`);
    assert.equal(matches.length, 1, `Expected one ${scenario} observation job`);
    const [observation] = matches;
    const id = positiveId(observation.id);
    const interval = completedInterval(observation, `${scenario} observation job`);
    assert(!usedJobs.has(id) && observation.run_attempt === attempt &&
      observation.runner_group_name === 'GitHub Actions' && observation.labels?.includes(runner) &&
      interval.start > activationFinished && interval.end <= startedAt, 'Observation job has the wrong attempt, runner or chronology');
    usedJobs.add(id);
    requireOwnerApproval(get, run, `desktop-native-${scenario}-${target}`, releaseOwner);

    const observed = completedStep(observation, 'Observe real Desktop pairing and clean up');
    const upload = completedStep(observation, 'Upload the completed native observation');
    assert(observed.number < upload.number && interval.start <= observed.start &&
      observed.end <= upload.start && upload.end <= interval.end,
      'Observation upload must follow the real observation and cleanup');

    const name = observationName(context, scenario);
    const [artifact] = findArtifacts(get, { runId: run, attempt, repositoryId }, source, [name], maxObservationZip);
    const created = Date.parse(get(`actions/artifacts/${artifact.id}`).created_at);
    assert(!usedArtifacts.has(artifact.id) && created >= upload.start && created <= upload.end,
      'Observation artifact was reused or created outside its upload step');
    usedArtifacts.add(artifact.id);
    const expected = nativeObservation({ source, inputs, context: { ...context, job: id }, candidate,
      windowsBaseline: scenario === 'upgrade' ? windowsBaseline : undefined }, scenario);
    assert.deepEqual(await readObservation(artifact, 'observation.json'), expected,
      `The ${scenario} observation differs from the approved candidate, catalog or completed checks`);
  }
}
