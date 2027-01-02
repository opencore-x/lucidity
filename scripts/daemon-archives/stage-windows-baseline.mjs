import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { positiveId, verifyDesktopApproval, verifyInputArtifact } from '../desktop-release/managed-input.mjs';
import { fileDigest, openArtifact } from '../desktop-release/runtime-artifacts.mjs';
import { baselineArtifactName, baselineEntries, baselineJobs, maxBaselineZip, runtimeArchive, sourceArchive,
  target, verifyBaselineBuild, verifyBaselineReceipt } from '../desktop-release/windows-baseline-receipt.mjs';
import { api } from '../prerelease/verify.mjs';
import { archivesDigest } from './verify.mjs';
import { requireCandidateUpgrade } from '../desktop-release/windows-baseline-source.mjs';

const maxEvidenceZip = 64 * 1024;
const checkedArtifact = ({ id, digest, size_in_bytes: size, name }) => ({ id, name, digest, size });

function requireSuccessfulJob(job, step) {
  assert(job?.status === 'completed' && job.conclusion === 'success', 'Require both successful hosted baseline jobs');
  const matches = job.steps?.filter(item => item.name === step) ?? [];
  assert(matches.length === 1 && matches[0].status === 'completed' && matches[0].conclusion === 'success',
    `Missing successful baseline step: ${step}`);
}

function requireFixedDeclaration(release) {
  const runtime = release.runtimeArchives[target];
  assert.deepEqual(Object.keys(release).sort(), ['archiveUrl', 'bytes', 'integrity', 'nodeMinimum',
    'platforms', 'runtimeArchives', 'stateEpoch', 'updateProtocol', 'version']);
  assert.equal(release.nodeMinimum, '22.13.0', 'Unexpected baseline Node minimum');
  assert.equal(release.stateEpoch, 1, 'Unexpected baseline state epoch');
  assert.deepEqual(Object.keys(runtime).sort(), ['archiveUrl', 'bytes', 'integrity']);
}

async function extractArchive(reader, directory, name, declaration) {
  const file = join(directory, name);
  await reader.extract(name, file, declaration.bytes);
  assert.equal(`sha512-${await fileDigest(file, 'sha512', 'base64', declaration.bytes)}`, declaration.integrity,
    `Baseline archive SHA-512 differs: ${name}`);
  return file;
}

/** Authenticate the official staging evidence and extract only its two declared archives. */
export async function stageVerifiedWindowsBaseline({ main, baselineRunId, artifactId, evidenceArtifactId, prereleaseRunId, directory }, {
  get = api, readCheckout = checkout, checkMain = requireMain, checkApproval = verifyDesktopApproval, readVersion, download,
} = {}) {
  const source = readCheckout();
  assert(/^[0-9a-f]{40}$/.test(main) && main === source.commit, 'Pin the full main SHA matching the checkout');
  checkMain(source);
  const approval = positiveId(prereleaseRunId);
  checkApproval(source, approval);
  requireCandidateUpgrade(source, readVersion);
  const runId = positiveId(baselineRunId);
  const { run, build: buildJob, verify: verifyJob } = baselineJobs(get, runId, source, { complete: true });
  requireSuccessfulJob(buildJob, 'Check installer digests and packed setup seal');
  requireSuccessfulJob(verifyJob, 'Verify the exact ZIP, install its EXE and check the setup seal');
  const workflow = { source: { commit: source.commit, tree: source.tree }, prereleaseRunId: approval, run,
    buildJobId: positiveId(buildJob.id) };
  const verifyJobId = positiveId(verifyJob.id);
  const id = positiveId(artifactId), evidenceId = positiveId(evidenceArtifactId);
  assert.notEqual(id, evidenceId, 'Supply separate baseline and verification artifacts');
  const artifact = get(`actions/artifacts/${id}`);
  const evidence = get(`actions/artifacts/${evidenceId}`);
  verifyInputArtifact(artifact, id, run, source, baselineArtifactName(runId), maxBaselineZip);
  verifyInputArtifact(evidence, evidenceId, run, source, `desktop-windows-baseline-evidence-${runId}-1`, maxEvidenceZip);
  const asset = checkedArtifact(artifact);

  assert(isAbsolute(directory), 'Supply an absolute staging directory');
  await mkdir(directory, { mode: 0o700 });
  try {
    const evidenceZip = join(directory, 'evidence.zip');
    const evidenceReader = await openArtifact(checkedArtifact(evidence), evidenceZip, ['receipt.json'], download);
    const receipt = evidenceReader.json('receipt.json');
    const build = verifyBaselineBuild(receipt.build, workflow);
    verifyBaselineReceipt(receipt, { build, artifact: asset, verifyJobId, installed: receipt.installed });
    const release = build.release;
    requireFixedDeclaration(release);
    await rm(evidenceZip);

    const assetZip = join(directory, 'baseline.zip');
    const reader = await openArtifact(asset, assetZip, baselineEntries, download);
    assert.deepEqual(reader.json('build.json'), build, 'Baseline ZIP build differs from the independent receipt');
    const managed = await extractArchive(reader, directory, sourceArchive, release);
    const runtime = await extractArchive(reader, directory, runtimeArchive, release.runtimeArchives[target]);
    await rm(assetZip);
    assert.deepEqual(readCheckout(), source, 'Source changed during baseline staging');
    checkMain(source);
    return { source, build, release, paths: { [release.version]: managed, [`${release.version}:${target}`]: runtime } };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

/** Prepare the publisher inputs without contacting R2, npm or the catalog. */
export async function stageWindowsBaselineArchives(input, services = {}) {
  const { directory } = input;
  const { source, release, paths } = await stageVerifiedWindowsBaseline(input, services);
  try {
    const { version, runtimeArchives } = release;
    await rm(paths[version]);
    await writeFile(join(directory, 'artifacts.json'), JSON.stringify({ [`${version}:${target}`]: paths[`${version}:${target}`] }),
      { flag: 'wx', mode: 0o600 });
    await writeFile(join(directory, 'release.json'), JSON.stringify(release), { flag: 'wx', mode: 0o600 });
    assert.deepEqual((services.readCheckout ?? checkout)(), source, 'Source changed during baseline staging');
    (services.checkMain ?? requireMain)(source);
    return { version, digest: archivesDigest(runtimeArchives), archives: JSON.stringify(runtimeArchives) };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
