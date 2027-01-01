import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { archiveTar } from '../desktop-release/archive-tools.mjs';
import { repository } from '../prerelease/verify.mjs';
import { archiveKey, archiveUrl, PLATFORMS } from './plan.mjs';
import { checkedArchives } from './publish.mjs';
import { stageHostedArchives, stagePublicationArchives } from './stage-hosted.mjs';
import { archivesDigest } from './verify.mjs';

const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), daemon: '0.20.0' };
const repo = { id: 18, full_name: repository };
const signingRun = { id: 32, run_attempt: 2, path: '.github/workflows/desktop-hosted-signing.yml',
  head_sha: source.commit, head_branch: 'main', repository: repo, head_repository: repo,
  event: 'workflow_dispatch', status: 'completed', conclusion: 'success' };

async function fixture(t, edit = () => {}) {
  const root = await mkdtemp(join(tmpdir(), 'desktop-runtime-publication-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const zip = join(root, 'fixture.zip');
  const members = [`lucidity-${source.daemon}-source.tgz`, 'artifacts.json', 'release.json'];
  const release = { version: source.daemon, platforms: [...PLATFORMS], runtimeArchives: {} };
  for (const platform of PLATFORMS) {
    const name = basename(archiveKey(source.daemon, platform));
    const bytes = Buffer.from(platform);
    await writeFile(join(root, name), bytes);
    members.push(name);
    release.runtimeArchives[platform] = { archiveUrl: archiveUrl(source.daemon, platform), bytes: bytes.length,
      integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` };
  }
  edit(release);
  await writeFile(join(root, 'release.json'), JSON.stringify(release));
  await writeFile(join(root, 'artifacts.json'), JSON.stringify({ '0.20.0:win32-x64': '/wrong/runner/path' }));
  await writeFile(join(root, members[0]), 'unused npm source fixture');
  if (process.platform === 'win32') execFileSync(archiveTar, ['-acf', zip, ...members], { cwd: root });
  else execFileSync('zip', ['-q', zip, ...members], { cwd: root });
  const bundle = await readFile(zip);
  const artifact = { id: 52, name: 'desktop-runtime-release-32-2', expired: false, size_in_bytes: bundle.length,
    digest: `sha256:${createHash('sha256').update(bundle).digest('hex')}`, workflow_run: {
      id: signingRun.id, head_branch: 'main', head_sha: source.commit, repository_id: repo.id, head_repository_id: repo.id,
    } };
  const input = { main: source.commit, signingRunId: '32', artifactId: '52', prereleaseRunId: '33', directory: join(root, 'release') };
  const run = { ...signingRun };
  let downloads = 0;
  const services = {
    readCheckout: () => source,
    checkMain: () => {},
    checkApproval: (current, approval) => assert.deepEqual([current, approval], [source, 33]),
    get(endpoint) {
      if (endpoint === 'actions/runs/32') return run;
      assert.equal(endpoint, 'actions/artifacts/52');
      return artifact;
    },
    async download({ id }, destination) {
      assert.equal(id, artifact.id);
      downloads++;
      await copyFile(zip, destination);
    },
  };
  return { root, input, run, artifact, services, release, downloads: () => downloads };
}

test('stages the exact signing attempt and binds checksum verification to the three published archive declarations', async t => {
  const { input, services, release } = await fixture(t);
  const receipt = await stageHostedArchives(input, services);
  assert.deepEqual(receipt, { version: source.daemon, digest: archivesDigest(release.runtimeArchives),
    archives: JSON.stringify(release.runtimeArchives) });
  const files = JSON.parse(await readFile(join(input.directory, 'artifacts.json'), 'utf8'));
  const checked = await checkedArchives(release, files);
  assert.deepEqual(checked.map(archive => archive.platform), PLATFORMS);
  assert.equal((await readdir(input.directory)).length, 5);
});

test('refuses mismatched main, approval, workflow, or attempt before reading ZIP contents', async t => {
  const { input, run, services, downloads } = await fixture(t);
  await assert.rejects(stageHostedArchives({ ...input, main: source.tree }, services), /Pin the full main SHA/);
  await assert.rejects(stageHostedArchives(input, { ...services, checkApproval: () => { throw Error('No approval'); } }), /No approval/);
  run.path = '.github/workflows/desktop-runtime-inputs.yml';
  await assert.rejects(stageHostedArchives(input, services), /Expected a successful/);
  run.path = signingRun.path;
  run.run_attempt = 3;
  await assert.rejects(stageHostedArchives(input, services), /another workflow run, attempt or source/);
  assert.equal(downloads(), 0);
});

test('rejects an altered ZIP or incomplete runtime declaration and removes incomplete staging', async t => {
  const { input, artifact, services } = await fixture(t, release => delete release.runtimeArchives['win32-x64']);
  const digest = artifact.digest;
  artifact.digest = 'sha256:' + '0'.repeat(64);
  await assert.rejects(stageHostedArchives(input, services), /ZIP SHA-256/);
  artifact.digest = digest;
  await assert.rejects(stageHostedArchives(input, services), /one declaration for every Desktop runtime/);
  await assert.rejects(readdir(input.directory), { code: 'ENOENT' });
});

test('desktop publication mode still refuses a Windows-only release declaration', async t => {
  const { input, services } = await fixture(t, release => {
    release.platforms = ['win32-x64'];
    release.runtimeArchives = { 'win32-x64': release.runtimeArchives['win32-x64'] };
  });
  await assert.rejects(stagePublicationArchives({ ...input, mode: 'desktop' }, services), /Expected the Desktop runtime matrix/);
  await assert.rejects(readdir(input.directory), { code: 'ENOENT' });
});
