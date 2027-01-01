import assert from 'node:assert/strict';
import { archiveUrl } from '../daemon-archives/plan.mjs';
import { repository } from '../prerelease/verify.mjs';
import { positiveId } from './managed-input.mjs';
import { fileDigest } from './runtime-artifacts.mjs';
import { windowsBaseline } from './windows-baseline-source.mjs';

export const baselineWorkflow = '.github/workflows/desktop-windows-baseline.yml';
export const target = 'win32-x64';
export const baselineInstaller = `Lucidity-Build-${windowsBaseline.version}-windows-x64.exe`;
export const sourceArchive = `lucidity-${windowsBaseline.daemonVersion}-source.tgz`;
export const runtimeArchive = `lucidity-${windowsBaseline.daemonVersion}-${target}.tgz`;
export const baselineEntries = ['build.json', baselineInstaller, sourceArchive, runtimeArchive];
export const baselineArtifactName = (runId, rehearsal) =>
  `desktop-windows-baseline${rehearsal ? '-rehearsal' : ''}-${runId}-1`;
export const maxBaselineZip = 2562 * 1024 ** 2;
const buildName = 'Build pinned Windows baseline';
const verifyName = 'Verify installed Windows baseline';
const sha256 = /^[a-f0-9]{64}$/;
const sha512 = /^[A-Za-z0-9+/]{86}==$/;
const bounded = (size, max) => Number.isSafeInteger(size) && size > 0 && size <= max;

export function baselineJobs(get, runId, source, { complete = false, rehearsal } = {}) {
  const run = get(`actions/runs/${runId}`);
  const head = rehearsal?.head ?? source.commit;
  const branch = rehearsal?.branch ?? 'main';
  assert(run.id === runId && run.run_attempt === 1 && run.path === baselineWorkflow &&
    run.event === (rehearsal ? 'pull_request' : 'workflow_dispatch') && run.head_branch === branch && run.head_sha === head &&
    run.repository?.full_name === repository && run.head_repository?.full_name === repository &&
    run.repository.id === run.head_repository.id && (complete
      ? run.status === 'completed' && run.conclusion === 'success' : run.status === 'in_progress'),
  'Require the original official baseline run for the checked source');
  const { jobs } = get(`actions/runs/${runId}/attempts/1/jobs?per_page=100`);
  function job(name) {
    const matches = jobs.filter(item => item.name === name);
    assert.equal(matches.length, 1, `Expected one job named ${name}`);
    const [value] = matches;
    assert(value.run_attempt === 1 && value.head_sha === head &&
      value.labels?.length === 1 && value.labels[0] === 'windows-latest', 'Unexpected baseline runner or source');
    return value;
  }
  const build = job(buildName);
  // The verification job may not exist until the build job completes.
  const verify = build.status === 'completed' ? job(verifyName) : undefined;
  return { run: { runId, attempt: 1, repositoryId: positiveId(run.repository.id) }, build, verify };
}

export function baselineReleaseId(seal) {
  return `windows-x64-${windowsBaseline.version}-${windowsBaseline.tree.slice(0, 20)}-setup-${seal.manifestSha256.slice(0, 20)}`;
}

export function verifyBaselineBuild(build, expected) {
  assert.equal(build.schema, 1);
  assert.deepEqual(build.workflow, expected, 'Baseline workflow source, approval, job or attempt differs');
  assert.deepEqual(build.baseline, windowsBaseline, 'Baseline source differs from its reviewed pin');
  assert(sha256.test(build.catalogKeysSha256), 'Missing reviewed catalog keys digest');
  const { installer, seal, release } = build;
  assert(installer?.name === baselineInstaller && sha256.test(installer.sha256) && sha512.test(installer.sha512) &&
    bounded(installer.size, 1024 ** 3), 'Unexpected baseline installer identity');
  assert(sha256.test(seal?.manifestSha256) && sha256.test(seal.archiveSha256) &&
    build.releaseId === baselineReleaseId(seal), 'Baseline release ID differs from its setup seal');
  assert(release?.version === windowsBaseline.daemonVersion && release.updateProtocol === 1 &&
    release.archiveUrl === `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${release.version}.tgz` &&
    sha512.test(release.integrity?.slice(7)) && release.integrity.startsWith('sha512-') &&
    bounded(release.bytes, 512 * 1024 ** 2), 'Unexpected baseline managed source declaration');
  assert.deepEqual(release.platforms, [target], 'Require a Windows-only baseline daemon');
  assert.deepEqual(Object.keys(release.runtimeArchives ?? {}), [target], 'Require the exact Windows runtime declaration');
  const runtime = release.runtimeArchives[target];
  assert(runtime.archiveUrl === archiveUrl(release.version, target) && runtime.integrity?.startsWith('sha512-') &&
    sha512.test(runtime.integrity.slice(7)) && bounded(runtime.bytes, 1024 ** 3), 'Unexpected baseline runtime archive');
  return build;
}

export function verifyBaselineReceipt(receipt, { build, artifact, verifyJobId, installed }) {
  assert.equal(receipt.schema, 1);
  assert.deepEqual(receipt.build, build, 'Receipt differs from the verified build');
  assert.deepEqual(receipt.artifact, artifact, 'Receipt differs from the immutable baseline ZIP');
  assert.equal(receipt.verifyJobId, verifyJobId, 'Receipt came from a different hosted verification job');
  assert.deepEqual(receipt.installed, installed, 'Receipt differs from the installed baseline evidence');
  assert.deepEqual(installed, {
    version: windowsBaseline.version, seal: build.seal, release: build.release, signedOut: true,
  }, 'Installed baseline version, release or setup seal differs');
}

export async function verifyBaselineInstaller(file, installer) {
  assert.equal(await fileDigest(file, 'sha256', 'hex', installer.size), installer.sha256,
    'Baseline EXE SHA-256 differs from the build');
}
