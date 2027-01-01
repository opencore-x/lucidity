import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repository } from '../prerelease/verify.mjs';
import { baselineHost } from './windows-baseline-host.mjs';
import { baselineInstaller, baselineReleaseId, baselineWorkflow, verifyBaselineBuild, verifyBaselineInstaller,
  verifyBaselineReceipt } from './windows-baseline-receipt.mjs';
import { verifyHistoricalCheckout, windowsBaseline } from './windows-baseline-source.mjs';

const hash = character => character.repeat(64);
const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40) };
const workflow = { source, prereleaseRunId: 99, run: { runId: 21, attempt: 1, repositoryId: 71 }, buildJobId: 11 };
const exe = Buffer.from('fixture');
const installer = { name: baselineInstaller, size: exe.length, sha256: createHash('sha256').update(exe).digest('hex'),
  sha512: createHash('sha512').update(exe).digest('base64') };
const seal = { manifestSha256: hash('c'), archiveSha256: hash('d') };
const integrity = `sha512-${installer.sha512}`;
const release = { version: '0.19.1', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.19.1.tgz',
  integrity, bytes: 8, platforms: ['win32-x64'], updateProtocol: 1, stateEpoch: 1, nodeMinimum: '22.13.0',
  runtimeArchives: { 'win32-x64': {
    archiveUrl: 'https://downloads.lucidity.build/computer-releases/0.19.1/lucidity-0.19.1-win32-x64.tgz', integrity, bytes: 12,
  } } };
const build = { schema: 1, workflow, baseline: windowsBaseline, releaseId: baselineReleaseId(seal),
  release, seal, installer, catalogKeysSha256: hash('e') };
const artifact = { id: 47, name: 'desktop-windows-baseline-21-1', digest: `sha256:${hash('f')}`, size: 100 };
const installed = { version: '0.7.1', seal, release, signedOut: true };

test('the historical checkout requires its pinned commit, tree and clean files', () => {
  const actual = [windowsBaseline.commit, windowsBaseline.tree, ''];
  const check = values => verifyHistoricalCheckout('/isolated', () => values.shift());
  check([...actual]);
  assert.throws(() => check([source.commit, ...actual.slice(1)]), /checkout commit/);
  assert.throws(() => check([actual[0], source.tree, '']), /checkout tree/);
  assert.throws(() => check([...actual.slice(0, 2), ' M package.json']), /dirty/);
});

test('staging binds the exact approved main, build and verification jobs, and original attempt', () => {
  const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_JOB: 'verify',
    GITHUB_REPOSITORY: repository, GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: source.commit, GITHUB_WORKFLOW_SHA: source.commit,
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF: `${repository}/${baselineWorkflow}@refs/heads/main`,
    PRERELEASE_RUN_ID: '99', GITHUB_RUN_ID: '21' };
  const repo = { full_name: repository, id: 71 };
  const run = { id: 21, run_attempt: 1, path: baselineWorkflow, event: 'workflow_dispatch', head_branch: 'main',
    head_sha: source.commit, repository: repo, head_repository: repo, status: 'in_progress' };
  const job = { head_sha: source.commit, run_attempt: 1, labels: ['windows-latest'] };
  const jobs = [{ ...job, id: 11, name: 'Build pinned Windows baseline', status: 'completed', conclusion: 'success' },
    { ...job, id: 12, name: 'Verify installed Windows baseline', status: 'in_progress' }];
  const check = (envOverride = {}, runOverride = {}, verifyOverride = {}) => baselineHost('verify', {
    env: { ...env, ...envOverride }, platform: 'win32', arch: 'x64', readCheckout: () => source,
    checkMain: value => assert.deepEqual(value, source), checkApproval: (_, id) => assert.equal(id, 99),
    get: endpoint => endpoint.endsWith('/jobs?per_page=100')
      ? { jobs: [jobs[0], { ...jobs[1], ...verifyOverride }] } : { ...run, ...runOverride },
  });
  assert.deepEqual(check(), { workflow, verifyJobId: 12 });
  assert.throws(() => check({ GITHUB_RUN_ATTEMPT: '2' }), /original hosted/);
  assert.throws(() => check({}, { run_attempt: 2 }), /original official/);
  assert.throws(() => check({}, {}, { labels: ['self-hosted', 'windows-latest'] }), /runner/);
  assert.throws(() => check({ PRERELEASE_RUN_ID: '100' }), /99/);
});

test('baseline evidence rejects substituted source, runtime, ZIP, job and installed seal', () => {
  const receipt = { schema: 1, build, artifact, installed, verifyJobId: 12 };
  const expected = { build, artifact, installed, verifyJobId: 12 };
  verifyBaselineBuild(build, workflow);
  verifyBaselineReceipt(receipt, expected);
  assert.throws(() => verifyBaselineBuild({ ...build, baseline: { ...windowsBaseline, tree: source.tree } }, workflow), /source/);
  assert.throws(() => verifyBaselineBuild({ ...build, release: { ...release, version: '0.20.1' } }, workflow), /source declaration/);
  assert.throws(() => verifyBaselineReceipt({ ...receipt, artifact: { ...artifact, digest: `sha256:${hash('1')}` } }, expected), /ZIP/);
  assert.throws(() => verifyBaselineReceipt({ ...receipt, verifyJobId: 13 }, expected), /job/);
  const wrongInstall = { ...installed, seal: { ...seal, archiveSha256: hash('2') } };
  assert.throws(() => verifyBaselineReceipt({ ...receipt, installed: wrongInstall }, { ...expected, installed: wrongInstall }), /setup seal/);
});

test('installer digest binds the bytes even when a substitute has the same size', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'windows-baseline-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, baselineInstaller);
  await writeFile(file, exe);
  await verifyBaselineInstaller(file, installer);
  await writeFile(file, Buffer.alloc(exe.length));
  await assert.rejects(verifyBaselineInstaller(file, installer), /SHA-256/);
});
