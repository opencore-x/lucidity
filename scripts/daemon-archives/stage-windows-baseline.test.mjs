import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { archiveTar } from '../desktop-release/archive-tools.mjs';
import { baselineArtifactName, baselineInstaller, baselineReleaseId, baselineWorkflow, runtimeArchive, sourceArchive,
  target } from '../desktop-release/windows-baseline-receipt.mjs';
import { windowsBaseline } from '../desktop-release/windows-baseline-source.mjs';
import { repository } from '../prerelease/verify.mjs';
import { archiveUrl, PLATFORMS } from './plan.mjs';
import { checkedArchives } from './publish.mjs';
import { stagePublicationArchives } from './stage-hosted.mjs';
import { stageVerifiedWindowsBaseline } from './stage-windows-baseline.mjs';
import { archivesDigest, verifyArchives } from './verify.mjs';

const hash = (algorithm, bytes, format = 'hex') => createHash(algorithm).update(bytes).digest(format);
const sha512 = bytes => hash('sha512', bytes, 'base64');
const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), version: '0.8.1', daemon: '0.20.2' };
const repo = { full_name: repository, id: 71 };
const originalRun = { id: 21, run_attempt: 1, path: baselineWorkflow, event: 'workflow_dispatch', head_sha: source.commit,
  head_branch: 'main', repository: repo, head_repository: repo, status: 'completed', conclusion: 'success' };
const success = { status: 'completed', conclusion: 'success' };
const job = { ...success, head_sha: source.commit, run_attempt: 1, labels: ['windows-latest'] };
const sourceBytes = Buffer.from('managed-source');
const runtimeBytes = Buffer.from('windows-runtime');
const installerBytes = Buffer.from('installer');
const seal = { manifestSha256: 'c'.repeat(64), archiveSha256: 'd'.repeat(64) };
const version = windowsBaseline.daemonVersion;
const declaration = (archiveUrl, bytes) => ({ archiveUrl, integrity: `sha512-${sha512(bytes)}`, bytes: bytes.length });

async function zipArtifact(root, id, name, files) {
  const directory = join(root, String(id));
  await mkdir(directory);
  for (const [filename, content] of Object.entries(files))
    await writeFile(join(directory, filename), Buffer.isBuffer(content) ? content : JSON.stringify(content));
  const zip = join(root, `${id}.zip`);
  const members = Object.keys(files);
  if (process.platform === 'win32') execFileSync(archiveTar, ['-acf', zip, ...members], { cwd: directory });
  else execFileSync('zip', ['-q', zip, ...members], { cwd: directory });
  const bytes = await readFile(zip);
  const identity = { id, name, size: bytes.length, digest: `sha256:${hash('sha256', bytes)}` };
  return { zip, identity, meta: { ...identity, expired: false, size_in_bytes: bytes.length, workflow_run: {
    id: originalRun.id, head_branch: 'main', head_sha: source.commit, repository_id: repo.id, head_repository_id: repo.id,
  } } };
}

async function fixture(t, { editBuild = () => {}, editAsset = () => {}, editReceipt = () => {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'desktop-baseline-publication-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const release = { version, platforms: [target], updateProtocol: 1, stateEpoch: 1, nodeMinimum: '22.13.0',
    ...declaration(`https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`, sourceBytes),
    runtimeArchives: { [target]: declaration(archiveUrl(version, target), runtimeBytes) } };
  const build = { schema: 1, baseline: windowsBaseline, releaseId: baselineReleaseId(seal), release, seal,
    workflow: { source: { commit: source.commit, tree: source.tree }, prereleaseRunId: 99, buildJobId: 11,
      run: { runId: originalRun.id, attempt: 1, repositoryId: repo.id } },
    catalogKeysSha256: 'e'.repeat(64),
    installer: { name: baselineInstaller, size: installerBytes.length, sha256: hash('sha256', installerBytes), sha512: sha512(installerBytes) } };
  editBuild(build);
  const members = { 'build.json': structuredClone(build), [baselineInstaller]: installerBytes,
    [sourceArchive]: sourceBytes, [runtimeArchive]: runtimeBytes };
  editAsset(members);
  const asset = await zipArtifact(root, 45, baselineArtifactName(originalRun.id), members);
  const receipt = { schema: 1, build, verifyJobId: 12, artifact: asset.identity,
    installed: { version: windowsBaseline.version, seal: structuredClone(build.seal), release, signedOut: true } };
  editReceipt(receipt);
  const evidence = await zipArtifact(root, 46, 'desktop-windows-baseline-evidence-21-1', { 'receipt.json': receipt });
  const input = { mode: 'windows-baseline', main: source.commit, prereleaseRunId: '99', baselineRunId: '21',
    artifactId: '45', evidenceArtifactId: '46', directory: join(root, 'release') };
  const run = { ...originalRun };
  const jobs = [
    { ...job, id: 11, name: 'Build pinned Windows baseline',
      steps: [{ ...success, name: 'Check installer digests and packed setup seal' }] },
    { ...job, id: 12, name: 'Verify installed Windows baseline',
      steps: [{ ...success, name: 'Verify the exact ZIP, install its EXE and check the setup seal' }] },
  ];
  const metadata = new Map([[45, asset], [46, evidence]]);
  let downloads = 0;
  const services = {
    readCheckout: () => source,
    checkMain: current => assert.deepEqual(current, source),
    checkApproval: (current, approval) => assert.deepEqual([current, approval], [source, 99]),
    readVersion(commit, path) {
      assert.deepEqual([commit, path], [source.commit, 'apps/daemon/package.json']);
      return '0.20.2';
    },
    get(endpoint) {
      if (endpoint === 'actions/runs/21') return run;
      if (endpoint === 'actions/runs/21/attempts/1/jobs?per_page=100') return { jobs };
      return metadata.get(Number(endpoint.split('/').at(-1))).meta;
    },
    async download({ id }, destination) {
      downloads++;
      await copyFile(metadata.get(id).zip, destination);
    },
  };
  return { input, services, run, jobs, asset, evidence, release, downloads: () => downloads };
}

test('stages only the exact Windows runtime from an independently verified official first attempt', async t => {
  const { input, services, release } = await fixture(t);
  const staged = await stagePublicationArchives(input, services);
  assert.deepEqual(staged, { version, archives: JSON.stringify(release.runtimeArchives),
    digest: archivesDigest(release.runtimeArchives) });
  const read = async name => JSON.parse(await readFile(join(input.directory, name), 'utf8'));
  assert.deepEqual(await read('release.json'), release);
  const files = await read('artifacts.json');
  const [archive] = await checkedArchives(release, files);
  assert.equal(archive.platform, target);
  assert.deepEqual((await readdir(input.directory)).sort(), ['artifacts.json', 'release.json', runtimeArchive].sort());
  await verifyArchives({ ...staged, archives: JSON.parse(staged.archives),
    fetch: async url => {
      assert.equal(url, archive.artifact.archiveUrl);
      return new Response(runtimeBytes);
    }, log: () => {} });
});

test('catalog staging retains the two authenticated inputs without the installer', async t => {
  const { input, services, release } = await fixture(t);
  const staged = await stageVerifiedWindowsBaseline(input, services);
  assert.deepEqual(staged.release, release);
  assert.deepEqual(await readFile(staged.paths[version]), sourceBytes);
  assert.deepEqual(await readFile(staged.paths[`${version}:${target}`]), runtimeBytes);
  assert.deepEqual((await readdir(input.directory)).sort(), [sourceArchive, runtimeArchive].sort());
});

test('rejects mismatched, unstable or non-upgrading candidates before reading baseline artifacts', async t => {
  const { input, services, downloads } = await fixture(t);
  for (const [desktop, daemon, npm, error] of [
    ['0.8.1', '0.20.1', '0.20.2', /versions differ/],
    ['0.8.1-rc.1', '0.20.2', '0.20.2', /stable candidate/],
    ['0.8.1', '0.20.2-rc.1', '0.20.2-rc.1', /stable candidate/],
    ['0.7.2', '0.20.2', '0.20.2', /must upgrade/],
    ['0.8.1', '0.19.2', '0.19.2', /must upgrade/],
  ]) {
    await assert.rejects(stageVerifiedWindowsBaseline(input, { ...services,
      readCheckout: () => ({ ...source, version: desktop, daemon: npm }),
      checkMain() {}, checkApproval() {}, readVersion: () => daemon,
      get: () => assert.fail('Must reject the candidate before reading the baseline run'),
    }), error);
  }
  assert.equal(downloads(), 0);
});

test('rejects an old-main baseline run or receipt for the patch candidate', async t => {
  const { input, services, run, downloads } = await fixture(t, {
    editBuild: build => { build.workflow.source.tree = 'd'.repeat(40); },
  });
  await assert.rejects(stageVerifiedWindowsBaseline(input, services), /workflow source, approval, job or attempt differs/);
  const before = downloads();
  run.head_sha = 'd'.repeat(40);
  await assert.rejects(stageVerifiedWindowsBaseline(input, services), /original official baseline run/);
  assert.equal(downloads(), before);
});

test('rejects rehearsal, reruns, wrong artifacts, unsuccessful jobs and missing approval before download', async t => {
  const { input, services, run, jobs, evidence, downloads } = await fixture(t);
  await assert.rejects(stagePublicationArchives(input, { ...services, checkApproval: () => { throw Error('Missing approval'); } }),
    /Missing approval/);
  run.event = 'pull_request';
  await assert.rejects(stagePublicationArchives(input, services), /original official baseline run/);
  run.event = originalRun.event;
  run.run_attempt = 2;
  await assert.rejects(stagePublicationArchives(input, services), /original official baseline run/);
  run.run_attempt = 1;
  jobs[1].steps[0].conclusion = 'skipped';
  await assert.rejects(stagePublicationArchives(input, services), /Missing successful baseline step/);
  jobs[1].steps[0].conclusion = 'success';
  evidence.meta.name = 'desktop-windows-baseline-rehearsal-evidence-21-1';
  await assert.rejects(stagePublicationArchives(input, services), /another workflow run, attempt or source/);
  assert.equal(downloads(), 0);
});

test('rejects a different installed seal, changed ZIP metadata and inconsistent build declarations', async t => {
  const changedSeal = await fixture(t, { editReceipt: receipt => { receipt.installed.seal.archiveSha256 = '0'.repeat(64); } });
  await assert.rejects(stagePublicationArchives(changedSeal.input, changedSeal.services), /setup seal differs/);
  const changedDigest = await fixture(t);
  changedDigest.evidence.meta.digest = 'sha256:' + '0'.repeat(64);
  await assert.rejects(stagePublicationArchives(changedDigest.input, changedDigest.services), /ZIP SHA-256/);
  const swappedBuild = await fixture(t, { editAsset: files => { files['build.json'].release.nodeMinimum = '23.0.0'; } });
  await assert.rejects(stagePublicationArchives(swappedBuild.input, swappedBuild.services), /differs from the independent receipt/);
  const multiPlatform = await fixture(t, { editBuild: build => { build.release.platforms = PLATFORMS; } });
  await assert.rejects(stagePublicationArchives(multiPlatform.input, multiPlatform.services), /Windows-only/);
});

test('rejects corrupted source or runtime bytes even with an authenticated ZIP and cleans output', async t => {
  for (const name of [sourceArchive, runtimeArchive]) {
    const { input, services } = await fixture(t, { editAsset: files => { files[name] = Buffer.alloc(files[name].length); } });
    await assert.rejects(stagePublicationArchives(input, services), new RegExp(`Baseline archive SHA-512 differs: ${name}`));
    await assert.rejects(readdir(input.directory), { code: 'ENOENT' });
  }
});

test('publication modes reject mixed selectors', async t => {
  const { input, services, downloads } = await fixture(t);
  assert.throws(() => stagePublicationArchives({ ...input, mode: 'desktop' }, services), /Baseline inputs/);
  assert.throws(() => stagePublicationArchives({ ...input, signingRunId: '100' }, services), /instead of a signing run/);
  await assert.rejects(stagePublicationArchives({ ...input, mode: 'desktop', baselineRunId: '',
    evidenceArtifactId: '' }, services), /numeric GitHub ID/);
  assert.equal(downloads(), 0);
});
