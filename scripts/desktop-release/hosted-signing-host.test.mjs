import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repository } from '../prerelease/verify.mjs';
import { requireHostedSigningHost, signingRun, signingWorkflow } from './hosted-signing-host.mjs';

const source = { commit: 'a'.repeat(40) };
const repo = { id: 1, full_name: repository };
const run = { id: 42, run_attempt: 2, head_sha: source.commit, head_branch: 'main', path: signingWorkflow,
  status: 'in_progress', event: 'workflow_dispatch', repository: repo, head_repository: repo };
const job = { name: 'Sign Mac installers', run_attempt: 2, status: 'in_progress', labels: ['macos-26'] };
const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_JOB: 'sign', GITHUB_REPOSITORY: repository,
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: source.commit,
  GITHUB_WORKFLOW_SHA: source.commit, GITHUB_WORKFLOW_REF: `${repository}/${signingWorkflow}@refs/heads/main`,
  GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '2' };

function fixture(overrides = {}) {
  const { runData = run, jobData = job, approval = 'approved', environment = 'desktop-release' } = overrides;
  return { platform: 'darwin', arch: 'arm64', env, get(path) {
    if (path === 'actions/runs/42') return runData;
    if (path === 'actions/runs/42/attempts/2/jobs?per_page=100') return { jobs: [jobData] };
    assert.equal(path, 'actions/runs/42/approvals');
    return [{ state: approval, environments: [{ name: environment }] }];
  } };
}

test('hosted Mac packaging requires the official running job and environment approval', () => {
  assert.deepEqual(requireHostedSigningHost(source, fixture()), { runId: 42, attempt: 2, repositoryId: 1 });
  for (const changes of [
    { RUNNER_ENVIRONMENT: 'self-hosted' }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REF: 'refs/heads/dev' },
    { GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/other.yml@refs/heads/main` }, { GITHUB_JOB: 'windows' },
    { GITHUB_WORKFLOW_SHA: 'b'.repeat(40) },
  ]) assert.throws(() => requireHostedSigningHost(source, { ...fixture(), env: { ...env, ...changes }, get: assert.fail }), /official hosted/);
  assert.throws(() => requireHostedSigningHost(source, { ...fixture(), arch: 'x64' }), /Apple Silicon/);
  assert.throws(() => requireHostedSigningHost(source, fixture({ runData: { ...run, run_attempt: 3 } })), /live signing workflow/);
  assert.throws(() => requireHostedSigningHost(source, fixture({ jobData: { ...job, labels: ['macos-15'] } })), /official macos-26/);
  assert.throws(() => requireHostedSigningHost(source, fixture({ approval: 'rejected' })), /approval for the desktop-release/);
  assert.throws(() => requireHostedSigningHost(source, fixture({ environment: 'other' })), /approval for the desktop-release/);
});

test('Windows archive transport must use the same official run', () => {
  assert.deepEqual(signingRun(source, 'windows', { ...env, GITHUB_JOB: 'windows' }, fixture().get),
    { runId: 42, attempt: 2, repositoryId: 1 });
});
