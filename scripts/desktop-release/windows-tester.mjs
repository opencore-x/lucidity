import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { api, repository } from '../prerelease/verify.mjs';
import { archiveUrl, PLATFORMS } from '../daemon-archives/plan.mjs';
import { positiveId } from './managed-input.mjs';

const workflow = '.github/workflows/desktop-windows-tester.yml';
const mainRef = 'refs/heads/main';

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
  const { jobs } = get(`actions/runs/${run.runId}/attempts/${run.attempt}/jobs?per_page=100`);
  for (const [name, label] of [['Verify runtime input matrix', 'ubuntu-latest'], ['Pack verified Windows runtime', 'windows-latest'],
    ['Sign Mac installers', 'macos-26']]) {
    assert(jobs.some(job => job.name === name && job.run_attempt === run.attempt && job.status === 'completed' &&
      job.conclusion === 'success' && job.labels?.includes(label)), `Missing successful signing job: ${name}`);
  }
  assert(get(`actions/runs/${run.runId}/approvals`).some(review => review.state === 'approved' &&
    review.environments?.some(environment => environment.name === 'desktop-release')), 'Desktop signing approval is missing');
}

export function verifyTesterRelease(finalRelease, managedRelease, windowsArchive) {
  const { runtimeArchives, ...original } = finalRelease;
  assert(isDeepStrictEqual(original, managedRelease), 'Final release differs from the verified managed source');
  assert.deepEqual(Object.keys(runtimeArchives ?? {}).sort(), [...PLATFORMS].sort(), 'Require the complete Desktop runtime matrix');
  for (const platform of PLATFORMS) {
    const archive = runtimeArchives[platform];
    assert(archive.archiveUrl === archiveUrl(original.version, platform) &&
      /^sha512-[A-Za-z0-9+/]{86}==$/.test(archive.integrity) && positiveId(archive.bytes) <= 1024 ** 3,
    `Invalid final archive for ${platform}`);
  }
  assert.deepEqual(runtimeArchives['win32-x64'], windowsArchive, 'Final Windows archive differs from the verified Windows receipt');
}
