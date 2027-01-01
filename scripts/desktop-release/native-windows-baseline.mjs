import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { checkCatalog } from './candidate.mjs';
import { positiveId, verifyInputRun } from './managed-input.mjs';
import { verifyInstalledDaemon } from './native-acceptance-inputs.mjs';
import { findArtifacts, fileDigest, openArtifact } from './runtime-artifacts.mjs';

const target = 'windows-x64';

async function loadContract() {
  try { return await import('./windows-baseline-receipt.mjs'); }
  catch (cause) { throw new Error('Require the reviewed Windows baseline staging verifier', { cause }); }
}

function baselineJob(job, stepName) {
  const start = Date.parse(job?.started_at), end = Date.parse(job?.completed_at);
  const steps = job?.steps?.filter(step => step.name === stepName) ?? [];
  assert(job?.status === 'completed' && job.conclusion === 'success' && job.runner_group_name === 'GitHub Actions' &&
    Number.isFinite(start) && end >= start && steps.length === 1 && steps[0].status === 'completed' &&
    steps[0].conclusion === 'success', 'Require the successful official Windows baseline job and seal check');
  return { start, end };
}

/** Verify the independent official staging receipt before accepting an EXE. */
export async function verifyWindowsBaseline({ get, readProof, source, runId, prereleaseRun, keysSha256, before }, {
  load = loadContract,
} = {}) {
  const { baselineWorkflow, baselineJobs, baselineArtifactName, maxBaselineZip, verifyBaselineBuild, verifyBaselineReceipt } = await load();
  const id = positiveId(runId);
  const path = `actions/runs/${id}`;
  const meta = get(path);
  const original = verifyInputRun(meta, id, source, baselineWorkflow);
  assert.equal(original.attempt, 1, 'Require the original official Windows baseline attempt');
  const { run, build: buildJob, verify: verifyJob } = baselineJobs(route => route === path ? meta : get(route), id, source, { complete: true });
  assert.deepEqual(run, original, 'Baseline jobs belong to another source or attempt');
  const built = baselineJob(buildJob, 'Check installer digests and packed setup seal');
  const checked = baselineJob(verifyJob, 'Verify the exact ZIP, install its EXE and check the setup seal');
  assert(Number.isFinite(before) && built.end <= checked.start && checked.end < before && buildJob.id !== verifyJob.id,
    'Official Windows baseline staging must finish before native readiness');
  const [artifact] = findArtifacts(get, run, source, [baselineArtifactName(id)], maxBaselineZip);
  const [evidence] = findArtifacts(get, run, source, [`desktop-windows-baseline-evidence-${id}-1`], 64 * 1024);
  assert.notEqual(artifact.id, evidence.id, 'Require independent Windows baseline evidence');
  for (const [item, interval] of [[artifact, built], [evidence, checked]]) {
    const created = Date.parse(get(`actions/artifacts/${item.id}`).created_at);
    assert(created >= interval.start && created <= interval.end, 'Baseline artifact was created outside its hosted job');
  }
  const receipt = await readProof(evidence, 'receipt.json');
  const build = verifyBaselineBuild(receipt.build, {
    source: { commit: source.commit, tree: source.tree }, prereleaseRunId: positiveId(prereleaseRun), run,
    buildJobId: positiveId(buildJob.id),
  });
  assert.equal(build.catalogKeysSha256, keysSha256, 'Windows baseline used another reviewed catalog key map');
  verifyBaselineReceipt(receipt, { build, artifact, verifyJobId: positiveId(verifyJob.id), installed: receipt.installed });
  const reference = {
    run: id, artifactId: artifact.id, artifactDigest: artifact.digest, evidenceId: evidence.id, evidenceDigest: evidence.digest,
    releaseId: build.releaseId, seal: build.seal,
  };
  return { artifact, build, reference };
}

export function requireWindowsBaselineCatalog(catalog, build, catalogDaemonSupported) {
  const { release, releaseId, baseline } = build;
  checkCatalog(catalog, [{ releaseId, platform: 'windows', arch: 'x64', version: baseline.version, protocols: [1] }], release.version);
  const daemon = catalog.daemons.find(entry => entry.artifact.version === release.version);
  assert.deepEqual(daemon?.artifact, release, 'Catalog baseline differs from the official staged daemon');
  assert(catalogDaemonSupported(catalog, release.version), 'Catalog does not support the reviewed Windows baseline daemon');
}

// Keep the verified EXE available only for the scoped native observation.
export async function withWindowsBaselineInstaller({ directory, stage, catalog, keys, catalogDaemonSupported }, observe, {
  load = loadContract, open = openArtifact, verifyInstalled = verifyInstalledDaemon,
} = {}) {
  assert(isAbsolute(directory), 'Require a private absolute runner scratch directory');
  const { artifact, build } = stage;
  requireWindowsBaselineCatalog(catalog, build, catalogDaemonSupported);
  const { baselineEntries, verifyBaselineInstaller } = await load();
  const scratch = await mkdtemp(join(directory, 'native-windows-baseline-'));
  try {
    const reader = await open(artifact, join(scratch, 'baseline.zip'), baselineEntries);
    assert.deepEqual(reader.json('build.json'), build, 'Baseline ZIP build differs from the independent receipt');
    const { name, size, sha512 } = build.installer;
    const path = join(scratch, name);
    await reader.extract(name, path, size);
    await verifyBaselineInstaller(path, build.installer);
    assert.equal(await fileDigest(path, 'sha512', 'base64', size), sha512, 'Windows baseline SHA-512 differs from the receipt');
    return await observe({ version: build.baseline.version, daemon: build.release.version, path,
      installer: { path: name, size, sha512 }, daemonSetupSha256: build.seal.manifestSha256,
      verifyInstalled: resources => verifyInstalled({ resources, target, expectedSeal: build.seal.manifestSha256,
        archiveSha256: build.seal.archiveSha256, release: build.release, keys }),
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
