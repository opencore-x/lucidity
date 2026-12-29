import assert from 'node:assert/strict';
import { api, repository } from '../prerelease/verify.mjs';
import { positiveId } from './managed-input.mjs';

export const signingWorkflow = '.github/workflows/desktop-hosted-signing.yml';
const signingEnvironment = 'desktop-release';
const mainRef = 'refs/heads/main';

export function signingRun(source, job, env = process.env, get = api) {
  assert(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_JOB === job && env.GITHUB_REPOSITORY === repository && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF === mainRef && env.GITHUB_SHA === source.commit && env.GITHUB_WORKFLOW_SHA === source.commit &&
    env.GITHUB_WORKFLOW_REF === `${repository}/${signingWorkflow}@${mainRef}`,
  'Expected the official hosted Desktop signing workflow on main');
  const runId = positiveId(env.GITHUB_RUN_ID), attempt = positiveId(env.GITHUB_RUN_ATTEMPT);
  const run = get(`actions/runs/${runId}`);
  assert(run.id === runId && run.run_attempt === attempt && run.path === signingWorkflow && run.status === 'in_progress' &&
    run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.head_sha === source.commit &&
    run.repository?.full_name === repository && run.head_repository?.full_name === repository &&
    run.repository.id === run.head_repository.id, 'The live signing workflow differs from the approved source or attempt');
  return { runId, attempt, repositoryId: positiveId(run.repository.id) };
}

export function requireHostedSigningHost(source, { platform = process.platform, arch = process.arch,
  env = process.env, get = api } = {}) {
  assert(platform === 'darwin' && arch === 'arm64', 'Hosted Mac packaging requires an Apple Silicon macOS runner');
  const run = signingRun(source, 'sign', env, get);
  const { jobs } = get(`actions/runs/${run.runId}/attempts/${run.attempt}/jobs?per_page=100`);
  assert(jobs.some(job => job.name === 'Sign Mac installers' && job.status === 'in_progress' &&
    job.run_attempt === run.attempt && job.labels?.includes('macos-26')), 'The official macos-26 signing job is not active');
  const reviews = get(`actions/runs/${run.runId}/approvals`);
  assert(reviews.some(review => review.state === 'approved' && review.environments?.some(environment => environment.name === signingEnvironment)),
    'Require approval for the desktop-release environment');
  return run;
}
