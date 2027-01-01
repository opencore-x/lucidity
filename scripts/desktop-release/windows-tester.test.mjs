import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveUrl, PLATFORMS } from '../daemon-archives/plan.mjs';
import { repository } from '../prerelease/verify.mjs';
import { requireHostedWindowsTester, verifyCompletedSigning, verifyTesterRelease } from './windows-tester.mjs';

const commit = 'a'.repeat(40);
const workflow = '.github/workflows/desktop-windows-tester.yml';
const repo = { full_name: repository, id: 3 };
const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_JOB: 'tester',
  GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: commit, GITHUB_WORKFLOW_SHA: commit, GITHUB_WORKFLOW_REF: `${repository}/${workflow}@refs/heads/main`,
  GITHUB_RUN_ID: '19', GITHUB_RUN_ATTEMPT: '2' };
const run = { id: 19, run_attempt: 2, path: workflow, status: 'in_progress', event: 'workflow_dispatch', head_branch: 'main',
  head_sha: commit, repository: repo, head_repository: repo };
const job = { name: 'Stage Windows tester installer', status: 'in_progress', run_attempt: 2, labels: ['windows-latest'] };

test('tester packaging requires the exact active native Windows hosted job', () => {
  const verify = (change = {}, active = run, worker = job) => requireHostedWindowsTester({ commit }, {
    platform: 'win32', arch: 'x64', env, ...change,
    get: path => path === 'actions/runs/19' ? active : { jobs: [worker] },
  });
  verify();
  for (const change of [{ platform: 'darwin' }, { arch: 'arm64' }, { env: {} },
    { env: { ...env, RUNNER_ENVIRONMENT: 'self-hosted' } }, { env: { ...env, GITHUB_REF: 'refs/heads/dev' } },
    { env: { ...env, GITHUB_SHA: 'b'.repeat(40) } }])
    assert.throws(() => verify(change), /official hosted/);
  assert.throws(() => verify({}, { ...run, run_attempt: 1 }), /source or attempt/);
  assert.throws(() => verify({}, run, { ...job, labels: ['self-hosted'] }), /Windows tester job/);
});

test('final runtime must come from the approved and successful signing attempt', () => {
  const jobs = [['Verify runtime input matrix', 'ubuntu-latest'], ['Pack verified Windows runtime', 'windows-latest'],
    ['Sign Mac installers', 'macos-26']].map(([name, label]) => ({
    name, labels: [label], status: 'completed', conclusion: 'success', run_id: 27, run_attempt: 2,
  }));
  const reviews = [{ state: 'approved', environments: [{ name: 'desktop-release' }] }];
  const verify = (steps, approvals) => verifyCompletedSigning({ runId: 27, attempt: 2 },
    path => path === 'actions/runs/27/attempts/2/jobs?per_page=100' ? { jobs: steps, total_count: steps.length } : approvals);
  assert.equal(verify(jobs, reviews), jobs[1]);
  assert.throws(() => verify(jobs.slice(0, 2), reviews), /Expected one signing job/);
  assert.throws(() => verify([...jobs, jobs[1]], reviews), /Expected one signing job/);
  assert.throws(() => verify(jobs.map(j => ({ ...j, run_id: 28 })), reviews), /Missing successful signing job/);
  assert.throws(() => verify(jobs.map(j => ({ ...j, run_attempt: 1 })), reviews), /Missing successful signing job/);
  assert.throws(() => verify(jobs, []), /approval is missing/);
});

test('the tester uses the unchanged managed daemon and exact Windows archive from the release', () => {
  const managed = { version: '0.20.0', platforms: [...PLATFORMS], bytes: 42 };
  const runtimeArchives = Object.fromEntries(PLATFORMS.map(platform => [platform, {
    archiveUrl: archiveUrl(managed.version, platform), integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 123,
  }]));
  const finalRelease = { ...managed, runtimeArchives };
  verifyTesterRelease(finalRelease, managed, runtimeArchives['win32-x64']);
  assert.throws(() => verifyTesterRelease({ ...finalRelease, bytes: 123 }, managed, runtimeArchives['win32-x64']), /managed source/);
  assert.throws(() => verifyTesterRelease({ ...managed }, managed, runtimeArchives['win32-x64']), /complete Desktop runtime matrix/);
  assert.throws(() => verifyTesterRelease(finalRelease, managed, { ...runtimeArchives['win32-x64'], bytes: 124 }), /Windows receipt/);
  assert.throws(() => verifyTesterRelease({ ...finalRelease, runtimeArchives: {
    ...runtimeArchives, 'darwin-arm64': { ...runtimeArchives['darwin-arm64'], archiveUrl: 'https://example.com/archive.tgz' },
  } }, managed, runtimeArchives['win32-x64']), /Invalid final archive/);
});
