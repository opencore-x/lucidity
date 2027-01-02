import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkout, json, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { archiveUrl } from '../daemon-archives/plan.mjs';
import { archivesDigest, verifyArchives } from '../daemon-archives/verify.mjs';
import { api, repository } from '../prerelease/verify.mjs';
import { positiveId, verifyDesktopApproval } from './managed-input.mjs';
import { desktopRehearsalEnv } from './rehearsal/page.mjs';
import { baselineJobs, baselineWorkflow, target } from './windows-baseline-receipt.mjs';
import { windowsBaseline } from './windows-baseline-source.mjs';

export function baselineInstallerEnv(env = process.env) {
  return { ...desktopRehearsalEnv(env), WINDIR: env.WINDIR, ProgramData: env.ProgramData,
    GITHUB_ACTIONS: env.GITHUB_ACTIONS, RUNNER_ENVIRONMENT: env.RUNNER_ENVIRONMENT,
    RUNNER_OS: env.RUNNER_OS, RUNNER_TEMP: env.RUNNER_TEMP };
}

export function baselineHost(phase, { env = process.env, get = api, readCheckout = checkout,
  checkMain = requireMain, checkApproval = verifyDesktopApproval, platform = process.platform, arch = process.arch } = {}) {
  assert(platform === 'win32' && arch === 'x64' && env.GITHUB_ACTIONS === 'true' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' && env.GITHUB_JOB === phase &&
    env.GITHUB_REPOSITORY === repository && env.GITHUB_RUN_ATTEMPT === '1', 'Require the original hosted Windows baseline job');
  const source = readCheckout();
  assert.equal(source.commit, env.GITHUB_SHA, 'Baseline workflow checkout changed');
  let rehearsal, prereleaseRunId;
  if (env.GITHUB_EVENT_NAME === 'pull_request') {
    assert(/^refs\/pull\/\d+\/merge$/.test(env.GITHUB_REF ?? '') &&
      /^[a-f0-9]{40}$/.test(env.BASELINE_PR_HEAD ?? '') && env.GITHUB_HEAD_REF && env.GITHUB_BASE_REF === 'dev',
    'Require the exact dev PR merge checkout for rehearsal');
    rehearsal = { head: env.BASELINE_PR_HEAD, branch: env.GITHUB_HEAD_REF };
  } else {
    assert(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/main' &&
      env.GITHUB_WORKFLOW_SHA === source.commit &&
      env.GITHUB_WORKFLOW_REF === `${repository}/${baselineWorkflow}@refs/heads/main`,
    'Use the approved main workflow to stage a baseline');
    checkMain(source);
    prereleaseRunId = positiveId(env.PRERELEASE_RUN_ID);
    checkApproval(source, prereleaseRunId);
  }
  const { run, build, verify } = baselineJobs(get, positiveId(env.GITHUB_RUN_ID), source, { rehearsal });
  if (phase === 'build') assert.equal(build.status, 'in_progress', 'Baseline build job is not active');
  else assert(build.status === 'completed' && build.conclusion === 'success' && verify?.status === 'in_progress',
    'Require the successful build and active verification job');
  const workflow = { source: { commit: source.commit, tree: source.tree }, ...(rehearsal ? { rehearsal } : { prereleaseRunId }), run,
    buildJobId: positiveId(build.id) };
  return { workflow, ...(verify ? { verifyJobId: positiveId(verify.id) } : {}) };
}

export async function checkBaselineRuntime(workflow, { version, runtimeArchives: archives }, fetch = globalThis.fetch) {
  assert.equal(version, windowsBaseline.daemonVersion, 'Unexpected baseline daemon version');
  assert.deepEqual(Object.keys(archives), [target], 'Require the Windows-only baseline runtime');
  const url = archiveUrl(version, target);
  assert.equal(archives[target].archiveUrl, url, 'Unexpected Windows baseline archive URL');
  const digest = archivesDigest(archives);
  if (workflow.rehearsal) return { digest, evidence: 'rehearsal only' };

  const response = await fetch(url, { method: 'HEAD', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return { digest, evidence: 'public URL unclaimed' };
  assert.equal(response.status, 200, 'Could not establish whether the immutable Windows baseline archive exists');
  try {
    await verifyArchives({ version, digest, archives, fetch, attempts: 1, log: () => {} });
  } catch (error) {
    throw new Error(`Published Windows baseline archive did not verify for declaration ${digest}. Preserve the published archive. ${error.message}`, { cause: error });
  }
  return { digest, evidence: 'already published with matching bytes' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [prepared, ...extra] = process.argv.slice(2);
    assert.equal(extra.length, 0, 'Supply at most one prepared runtime record');
    const { workflow } = baselineHost('build');
    if (prepared) {
      const { digest, evidence } = await checkBaselineRuntime(workflow, json(prepared).release);
      console.log(`Windows baseline runtime declaration SHA-256: ${digest} (${evidence})`);
    } else console.log(JSON.stringify(workflow, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
