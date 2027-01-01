import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { api, repository } from '../prerelease/verify.mjs';
import { archiveUrl, PLATFORMS } from '../daemon-archives/plan.mjs';
import { findArtifacts, positiveId } from './managed-input.mjs';
import { fileDigest, maxArtifactBytes, openArtifact } from './runtime-artifacts.mjs';

const workflow = '.github/workflows/desktop-windows-tester.yml';
const mainRef = 'refs/heads/main';
const target = 'win32-x64';

export function requireHostedWindowsTester(source, { platform = process.platform, arch = process.arch, env = process.env, get = api } = {}) {
  assert(platform === 'win32' && arch === 'x64' && env.GITHUB_ACTIONS === 'true' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' && env.GITHUB_JOB === 'tester' &&
    env.GITHUB_REPOSITORY === repository && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF === mainRef && env.GITHUB_SHA === source.commit && env.GITHUB_WORKFLOW_SHA === source.commit &&
    env.GITHUB_WORKFLOW_REF === `${repository}/${workflow}@${mainRef}`,
  'Use the official hosted Windows x64 tester workflow on current main');
  const id = positiveId(env.GITHUB_RUN_ID), attempt = positiveId(env.GITHUB_RUN_ATTEMPT);
  const run = get(`actions/runs/${id}`);
  assert(run.id === id && run.run_attempt === attempt && run.path === workflow && run.status === 'in_progress' &&
    run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.head_sha === source.commit &&
    run.repository?.full_name === repository && run.head_repository?.full_name === repository &&
    run.repository.id === run.head_repository.id, 'The live tester workflow differs from the approved source or attempt');
  const { jobs } = get(`actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`);
  assert(jobs.some(job => job.name === 'Stage Windows tester installer' && job.status === 'in_progress' &&
    job.run_attempt === attempt && job.labels?.includes('windows-latest')), 'The official Windows tester job is not active');
}

export function verifyCompletedSigning(run, get = api) {
  const { jobs, total_count } = get(`actions/runs/${run.runId}/attempts/${run.attempt}/jobs?per_page=100`);
  assert(Array.isArray(jobs) && total_count === jobs.length, 'Incomplete signing job listing');
  function successfulJob(name, label) {
    const matches = jobs.filter(job => job.name === name);
    assert.equal(matches.length, 1, `Expected one signing job: ${name}`);
    const [job] = matches;
    assert(job.run_id === run.runId && job.run_attempt === run.attempt && job.status === 'completed' &&
      job.conclusion === 'success' && job.labels?.includes(label), `Missing successful signing job: ${name}`);
    return job;
  }
  successfulJob('Verify runtime input matrix', 'ubuntu-latest');
  const windows = successfulJob('Pack verified Windows runtime', 'windows-latest');
  successfulJob('Sign Mac installers', 'macos-26');
  assert(get(`actions/runs/${run.runId}/approvals`).some(review => review.state === 'approved' &&
    review.environments?.some(environment => environment.name === 'desktop-release')), 'Desktop signing approval is missing');
  return windows;
}

export function windowsRuntimeReceipt(plan, catalogTrustSha256, artifact) {
  return { schema: 2, platform: target, plan, catalogTrustSha256, artifact };
}

function verifyArchive(archive, version, platform) {
  assert(archive?.archiveUrl === archiveUrl(version, platform) &&
    /^sha512-[A-Za-z0-9+/]{86}==$/.test(archive.integrity) && positiveId(archive.bytes) === archive.bytes &&
    archive.bytes <= 1024 ** 3, `Invalid final archive for ${platform}`);
}

export async function fetchWindowsRuntime({ source, run, catalogTrustSha256, work, expectedPlan, expectedId, windowsJob },
  { get = api, download } = {}) {
  const name = `desktop-windows-runtime-${run.runId}-${run.attempt}`;
  const [artifact] = findArtifacts(get, run, source, [name], maxArtifactBytes, 'main', { requireComplete: true });
  if (windowsJob) {
    const created = Date.parse(get(`actions/artifacts/${artifact.id}`).created_at);
    assert(windowsJob.head_sha === source.commit && created >= Date.parse(windowsJob.started_at) &&
      created <= Date.parse(windowsJob.completed_at), 'Windows artifact was created outside the exact signing job');
  } else {
    assert(expectedPlan && artifact.id === expectedId, 'Windows artifact differs from the successful native job');
  }
  const zip = join(work, 'windows.zip'), output = join(work, 'windows.tgz');
  try {
    const reader = await openArtifact(artifact, zip, ['runtime.tgz', 'runtime.json'], download);
    const receipt = reader.json('runtime.json');
    const plan = expectedPlan ?? receipt.plan;
    assert.deepEqual(plan?.source, source, 'Windows runtime plan belongs to another source');
    assert.deepEqual(receipt, windowsRuntimeReceipt(plan, catalogTrustSha256, receipt.artifact),
      'Windows runtime differs from the verified matrix or catalog trust');
    assert.deepEqual(Object.keys(receipt.artifact ?? {}).sort(), ['archiveUrl', 'bytes', 'integrity']);
    const release = plan.managed.release;
    verifyArchive(receipt.artifact, release.version, target);
    await reader.extract('runtime.tgz', output, receipt.artifact.bytes);
    assert.equal(`sha512-${await fileDigest(output, 'sha512', 'base64', receipt.artifact.bytes)}`, receipt.artifact.integrity,
      'Windows runtime digest differs from the native packing receipt');
    return { plan, runtime: { platform: target, artifact: receipt.artifact, release, output } };
  } finally { await rm(zip, { force: true }); }
}

export function verifyTesterRelease(finalRelease, managedRelease, windowsArchive) {
  const { runtimeArchives, ...original } = finalRelease;
  assert(isDeepStrictEqual(original, managedRelease), 'Final release differs from the verified managed source');
  assert.deepEqual(Object.keys(runtimeArchives ?? {}).sort(), [...PLATFORMS].sort(), 'Require the complete Desktop runtime matrix');
  for (const platform of PLATFORMS) verifyArchive(runtimeArchives[platform], original.version, platform);
  assert.deepEqual(runtimeArchives['win32-x64'], windowsArchive, 'Final Windows archive differs from the verified Windows receipt');
}
