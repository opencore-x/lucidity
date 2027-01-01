import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sha256 } from '../infra/daemon-updates/activate-internal-catalog.mjs';
import { nativeInputs, nativeJob, observeReviewedCatalog } from '../scripts/desktop-release/native-acceptance-driver.mjs';
import { nativeAcceptanceWorkflow } from '../scripts/desktop-release/native-acceptance.mjs';

test('the exact-main native workflow gives each target scenario a separate protected job', () => {
  const workflow = readFileSync(new URL('../' + nativeAcceptanceWorkflow, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const [native, acceptance] = workflow.split('\njobs:\n')[1].split(/\n(?= {2}[a-z]+:\n)/);
  assert.match(workflow, /^on:\n  workflow_dispatch:\n/m);
  assert.match(workflow, /^permissions:\n  contents: read\n  actions: read$/m);
  assert.doesNotMatch(workflow, /contents: write|actions: write|id-token:|pull_request/);
  for (const job of [native, acceptance]) {
    assert.match(job, /github\.ref == 'refs\/heads\/main' && github\.sha == inputs\.commit/);
    assert.match(job, /github\.run_attempt == '1'/);
    assert.match(job, /target: \[macos-arm64, macos-x64, windows-x64\]/);
    assert.match(job, /runs-on:.*'windows-latest'/);
  }
  assert.match(native, /format\('Native readiness \(\{0\}\)'/);
  assert.match(native, /scenario: .*\["readiness"\].*\["fresh","upgrade"\]/);
  assert.match(native, /environment: desktop-native-\$\{\{ matrix.scenario \}\}-\$\{\{ matrix.target \}\}/);
  const [setup, observe] = native.split('      - id: observe\n');
  assert.match(setup, /ref: \$\{\{ github.sha \}\}\n          fetch-depth: 2\n          persist-credentials: false/);
  assert.doesNotMatch(setup, /secrets\./);
  assert.deepEqual([...observe.matchAll(/secrets\.(\w+)/g)].map(m => m[1]), ['DESKTOP_NATIVE_TICKET']);
  assert.match(observe, /if: matrix.scenario == 'readiness'\n/);
  assert.match(observe, /path: \$\{\{ steps.observe.outputs.receipt \}\}\n          if-no-files-found: error/);
  assert.match(observe, /name: desktop-native-readiness-\$\{\{ github.run_id \}\}-\$\{\{ github.run_attempt \}\}-\$\{\{ matrix.target \}\}/);
  assert.match(observe, /name: desktop-native-observation-\$\{\{ github.run_id \}\}-\$\{\{ github.run_attempt \}\}-\$\{\{ matrix.target \}\}-\$\{\{ matrix.scenario \}\}/);
  assert.match(acceptance, /name: Native acceptance \(\$\{\{ matrix.target \}\}\)/);
  assert.match(acceptance, /needs: native/);
  assert.match(acceptance, /NATIVE_SCENARIO: aggregate/);
  assert.match(acceptance, /name: desktop-native-acceptance-\$\{\{ github.run_id \}\}-\$\{\{ github.run_attempt \}\}-\$\{\{ matrix.target \}\}/);
  assert.match(acceptance, /path: \$\{\{ steps.assemble.outputs.receipt \}\}\n          if-no-files-found: error/);
  assert.doesNotMatch(acceptance, /secrets\.|environment:|always\(\)|continue-on-error/);
  assert.match(observe, /WINDOWS_BASELINE_RUN:.*matrix\.target == 'windows-x64'.*inputs\.windows_baseline_run/);
  assert.doesNotMatch(acceptance, /WINDOWS_BASELINE_RUN/);
});

const commit = 'a'.repeat(40);
const repo = { id: 1, full_name: 'opencore-x/lucidity' };
const keys = 'd'.repeat(64), catalog = 'f'.repeat(64);

test('readiness does not consume a post-activation plan and observations require its exact bindings', () => {
  const env = { NATIVE_SCENARIO: 'readiness', CATALOG_SHA256: catalog, KEYS_SHA256: keys, PRERELEASE_RUN: '42' };
  assert.deepEqual(nativeInputs(env), { scenario: 'readiness', catalogSha256: catalog, keysSha256: keys, prereleaseRun: 42 });
  const zip = 'sha256:' + catalog;
  const plan = { prereleaseRun: 42, keysSha256: keys, archiveVerificationRun: 41, nativeReadinessRun: 91,
    signingRun: 51, windowsRun: 52, previousSha256: keys, installerDigests: { mac: zip, windows: zip },
    compatibility: { clientProtocols: [1], features: [], serverProtocols: [1] }, macNotes: 'Mac release', windowsNotes: 'Windows release' };
  const upgrade = { ...env, NATIVE_SCENARIO: 'upgrade', CATALOG_RUN: '93', RELEASE_PLAN: JSON.stringify(plan) };
  assert.equal(nativeInputs(upgrade).catalogRun, 93);
  assert.deepEqual(nativeInputs(upgrade).plan, plan);
  assert.throws(() => nativeInputs({ ...upgrade, RELEASE_PLAN: JSON.stringify({ ...plan, installerDigests: { mac: zip } }) }));
  const { installerDigests, ...rest } = plan;
  assert.throws(() => nativeInputs({ ...upgrade, RELEASE_PLAN: JSON.stringify({ ...rest,
    nativeAcceptance: { macDigest: installerDigests.mac, windowsDigest: installerDigests.windows, evidence: 'manual' },
  }) }));
  assert.throws(() => nativeInputs({ ...upgrade, NATIVE_SCENARIO: 'readiness' }), /before catalog activation/);
  assert.throws(() => nativeInputs({ ...upgrade, PRERELEASE_RUN: '43' }), /reviewed activation plan/);
  assert.throws(() => nativeInputs({ ...upgrade, KEYS_SHA256: catalog }), /reviewed activation plan/);
  assert.throws(() => nativeInputs({ ...upgrade, CATALOG_RUN: '' }), /numeric GitHub ID/);
  const windowsReadiness = { ...env, NATIVE_TARGET: 'windows-x64' };
  assert.throws(() => nativeInputs(windowsReadiness), /numeric GitHub ID/);
  assert.equal(nativeInputs({ ...windowsReadiness, WINDOWS_BASELINE_RUN: '71' }).windowsBaselineRun, 71);
  assert.throws(() => nativeInputs({ ...upgrade, WINDOWS_BASELINE_RUN: '71' }), /baseline bound to readiness/);
});

test('a live native job must match exact main, attempt, matrix runner and protected approval', () => {
  const env = { NATIVE_TARGET: 'macos-arm64', RUNNER_OS: 'macOS', RUNNER_ARCH: 'ARM64', GITHUB_ACTIONS: 'true',
    RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_JOB: 'native', GITHUB_REPOSITORY: repo.full_name,
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: commit, RELEASE_COMMIT: commit,
    GITHUB_WORKFLOW_SHA: commit, GITHUB_WORKFLOW_REF: `${repo.full_name}/${nativeAcceptanceWorkflow}@refs/heads/main`,
    GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '7', DESKTOP_RELEASE_OWNER: 'owner' };
  const environment = 'desktop-native-readiness-macos-arm64';
  const owner = { login: 'owner', id: 9 };
  const job = { id: 6, name: 'Native readiness (macos-arm64)', run_attempt: 1, status: 'in_progress',
    runner_group_name: 'GitHub Actions', labels: ['macos-26'], started_at: '2026-12-30T18:00:00Z' };
  const run = { id: 7, run_attempt: 1, status: 'in_progress', path: nativeAcceptanceWorkflow, event: 'workflow_dispatch',
    head_branch: 'main', head_sha: commit, repository: repo, head_repository: repo };
  const approval = { state: 'approved', user: owner, environments: [{ id: 3, name: environment }] };
  const responses = {
    'actions/runs/7': run,
    'actions/runs/7/attempts/1/jobs?per_page=100': { jobs: [job] },
    'actions/runs/7/approvals': [approval],
    [`environments/${environment}`]: { id: 3, deployment_branch_policy: { custom_branch_policies: true },
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: owner }] }] },
    [`environments/${environment}/deployment-branch-policies`]: {
      total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }],
    },
  };
  const args = { env, get: path => responses[path], platform: 'darwin', arch: 'arm64' };
  assert.equal(nativeJob({ commit }, 'readiness', args).job, 6);
  for (const change of [{ GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_REF: 'refs/heads/dev' }, { RELEASE_COMMIT: 'x' }]) {
    assert.throws(() => nativeJob({ commit }, 'readiness', { ...args, env: { ...env, ...change } }), /exact main/);
  }
  assert.throws(() => nativeJob({ commit }, 'readiness', { ...args, platform: 'win32' }), /supported native runner/);
  assert.throws(() => nativeJob({ commit }, 'fresh', args), /one live native job/);
  job.labels = ['macos-15'];
  assert.throws(() => nativeJob({ commit }, 'readiness', args), /Unexpected hosted native job/);
  job.labels = ['macos-26'];
  approval.state = 'rejected';
  assert.throws(() => nativeJob({ commit }, 'readiness', args), /must approve/);
  job.name = 'Native acceptance (macos-arm64)';
  const aggregate = { ...args, env: { ...env, GITHUB_JOB: 'acceptance' } };
  assert.equal(nativeJob({ commit }, 'aggregate', aggregate).repositoryId, repo.id);
  assert.throws(() => nativeJob({ commit }, 'aggregate', args), /exact main/);

  const windowsEnvironment = 'desktop-native-upgrade-windows-x64';
  job.name = 'Native observation (windows-x64, upgrade)';
  job.labels = ['windows-latest'];
  approval.state = 'approved';
  approval.environments[0].name = windowsEnvironment;
  responses[`environments/${windowsEnvironment}`] = responses[`environments/${environment}`];
  responses[`environments/${windowsEnvironment}/deployment-branch-policies`] = responses[`environments/${environment}/deployment-branch-policies`];
  const windows = { ...args, platform: 'win32', arch: 'x64', env: { ...env, NATIVE_TARGET: 'windows-x64', RUNNER_OS: 'Windows', RUNNER_ARCH: 'X64' } };
  assert.equal(nativeJob({ commit }, 'upgrade', windows).job, 6);
  assert.throws(() => nativeJob({ commit }, 'upgrade', { ...windows, arch: 'arm64' }), /supported native runner/);
  approval.environments[0].name = 'desktop-native-fresh-windows-x64';
  assert.throws(() => nativeJob({ commit }, 'upgrade', windows), /must approve/);
});

test('readiness rejects changed catalog bytes and failed observations before any result', async () => {
  const digest = sha256('catalog');
  const calls = [];
  const read = async () => { calls.push('read'); return 'catalog'; };
  await observeReviewedCatalog(digest, read, async () => { calls.push('observe'); });
  assert.deepEqual(calls, ['read', 'observe', 'read']);
  await assert.rejects(observeReviewedCatalog(sha256('other'), read, () => assert.fail('must not observe')), /reviewed predecessor/);
  const reads = ['catalog', 'other'];
  await assert.rejects(observeReviewedCatalog(digest, () => reads.shift(), () => {}), /changed during readiness/);
  await assert.rejects(observeReviewedCatalog(digest, read, () => { throw Error('cleanup failed'); }), /cleanup failed/);
});
