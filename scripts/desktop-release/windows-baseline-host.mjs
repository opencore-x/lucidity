import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { api, repository } from '../prerelease/verify.mjs';
import { positiveId, verifyDesktopApproval } from './managed-input.mjs';
import { baselineJobs, baselineWorkflow } from './windows-baseline-receipt.mjs';

export function baselineHost(phase, { env = process.env, get = api, readCheckout = checkout,
  checkMain = requireMain, checkApproval = verifyDesktopApproval, platform = process.platform, arch = process.arch } = {}) {
  assert(platform === 'win32' && arch === 'x64' && env.GITHUB_ACTIONS === 'true' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' && env.GITHUB_JOB === phase &&
    env.GITHUB_REPOSITORY === repository && env.GITHUB_RUN_ATTEMPT === '1', 'Require the original hosted Windows baseline job');
  const source = readCheckout();
  assert.equal(source.commit, env.GITHUB_SHA, 'Baseline workflow checkout changed');
  if (env.GITHUB_EVENT_NAME === 'pull_request') {
    assert(phase === 'build' && /^refs\/pull\/\d+\/merge$/.test(env.GITHUB_REF ?? ''),
      'PR rehearsal may only build on a pull request merge checkout');
    return null;
  }
  assert(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_WORKFLOW_SHA === source.commit &&
    env.GITHUB_WORKFLOW_REF === `${repository}/${baselineWorkflow}@refs/heads/main`,
  'Use the approved main workflow to stage a baseline');
  checkMain(source);
  const prereleaseRunId = positiveId(env.PRERELEASE_RUN_ID);
  checkApproval(source, prereleaseRunId);
  const { run, build, verify } = baselineJobs(get, positiveId(env.GITHUB_RUN_ID), source);
  if (phase === 'build') assert.equal(build.status, 'in_progress', 'Baseline build job is not active');
  else assert(build.status === 'completed' && build.conclusion === 'success' && verify?.status === 'in_progress',
    'Require the successful build and active verification job');
  const workflow = { source: { commit: source.commit, tree: source.tree }, prereleaseRunId, run,
    buildJobId: positiveId(build.id) };
  return { workflow, ...(verify ? { verifyJobId: positiveId(verify.id) } : {}) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(process.argv.length, 2);
    console.log(JSON.stringify(baselineHost('build')?.workflow ?? null, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
