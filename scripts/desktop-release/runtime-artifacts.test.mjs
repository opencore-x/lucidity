import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { archiveUrl, PLATFORMS } from '../daemon-archives/plan.mjs';
import { repository } from '../prerelease/verify.mjs';
import { archiveTar } from './archive-tools.mjs';
import { nodeDistribution } from './hosted-node.mjs';
import { runtimeReceipt } from './hosted-runtime-inputs.mjs';
import { managedWorkflow } from './managed-input.mjs';
import { fetchVerifiedRuntime, openArtifact, preflightRuntimeInputs } from './runtime-artifacts.mjs';
import { fetchWindowsRuntime, windowsRuntimeReceipt } from './windows-tester.mjs';

const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), daemon: '0.19.0' };
const runtimeWorkflow = '.github/workflows/desktop-runtime-inputs.yml';
const host = { id: 17, full_name: repository };
const runtimes = { id: 42, run_attempt: 2, path: runtimeWorkflow, repository: host, head_repository: host, head_branch: 'main',
  head_sha: source.commit, status: 'completed', conclusion: 'success', event: 'workflow_dispatch' };
const managedRun = { ...runtimes, id: 41, run_attempt: 1, path: managedWorkflow };
const managed = { schema: 1, repository, workflow: managedWorkflow, commit: source.commit, tree: source.tree,
  runId: 41, attempt: 1, prereleaseRunId: 40, release: {
    version: source.daemon, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${source.daemon}.tgz`,
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 10, platforms: PLATFORMS,
  } };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const artifact = (run, id, name, bytes) => ({
  id, name, digest: 'sha256:' + hash(bytes), size_in_bytes: bytes.length, expired: false,
  workflow_run: { id: run.id, head_branch: 'main', head_sha: source.commit, repository_id: host.id, head_repository_id: host.id },
});

test('reads nested installer manifests only from an authenticated ZIP inventory', async t => {
  const root = await mkdtemp(join(tmpdir(), 'lucidity-installer-zip-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'assets', 'downloads.json'), '{"assets":[]}');
  const zip = join(root, 'installer.zip');
  if (process.platform === 'win32') execFileSync(archiveTar, ['-acf', zip, 'assets/downloads.json'], { cwd: root });
  else execFileSync('zip', ['-q', zip, 'assets/downloads.json'], { cwd: root });
  const bytes = await readFile(zip);
  const metadata = { id: 61, name: 'desktop-installer-fixture', digest: 'sha256:' + hash(bytes), size: bytes.length };
  const inventory = entries => {
    assert.deepEqual(entries, ['assets/downloads.json']);
    return entries;
  };
  const open = pin => openArtifact(pin, join(root, 'incoming.zip'), inventory, (_, to) => copyFile(zip, to));
  const reader = await open(metadata);
  assert.deepEqual(reader.json('assets/downloads.json'), { assets: [] });
  assert.equal(reader.text('assets/downloads.json'), '{"assets":[]}');
  assert.throws(() => reader.text('assets/*.json'));
  await assert.rejects(open({ ...metadata, digest: 'sha256:' + 'a'.repeat(64) }), /ZIP SHA-256/);
});

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'lucidity-signing-inputs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const published = [];
  const blobs = new Map();
  const downloads = [];
  const put = async (platform, edit = x => x, changeBytes = false) => {
    const id = PLATFORMS.indexOf(platform) + 50;
    const stage = join(root, platform);
    await mkdir(stage, { recursive: true });
    const bytes = Buffer.from('test runtime ' + platform);
    const receipt = runtimeReceipt(managed, { ...nodeDistribution(platform), npmVersion: '10.9.9' },
      { platform, sha256: hash(bytes), bytes: bytes.length, unpackedBytes: bytes.length, files: 1 });
    await writeFile(join(stage, 'runtime-input.json'), JSON.stringify(edit(receipt)));
    await writeFile(join(stage, 'inputs.tgz'), changeBytes ? Buffer.alloc(bytes.length) : bytes);
    const zip = join(root, `${platform}.zip`);
    await rm(zip, { force: true });
    if (process.platform === 'win32') execFileSync(archiveTar, ['-acf', zip, 'runtime-input.json', 'inputs.tgz'], { cwd: stage });
    else execFileSync('zip', ['-q', zip, 'runtime-input.json', 'inputs.tgz'], { cwd: stage });
    const metadata = artifact(runtimes, id, `desktop-runtime-inputs-${runtimes.id}-${runtimes.run_attempt}-${platform}`, await readFile(zip));
    published[PLATFORMS.indexOf(platform)] = metadata;
    blobs.set(id, zip);
  };
  for (const platform of PLATFORMS) await put(platform);
  const services = {
    readCheckout: () => source, checkMain: () => {}, checkApproval: () => 40,
    get(endpoint) {
      if (endpoint === 'actions/runs/42') return runtimes;
      if (endpoint === 'actions/runs/41') return managedRun;
      if (endpoint === 'actions/runs/42/artifacts?per_page=100') return { total_count: published.length, artifacts: published };
      assert.equal(endpoint, 'actions/runs/41/artifacts?per_page=100');
      return { total_count: 1, artifacts: [artifact(managedRun, 49, 'desktop-managed-input-41-1', Buffer.from('managed'))] };
    },
    async download(artifact, file) {
      downloads.push(artifact.id);
      await copyFile(blobs.get(artifact.id), file);
    },
  };
  return { root, put, services, published, downloads };
}

test('authenticates all three runtime inputs before releasing a plan and binds a later fetch to it', async t => {
  const f = await fixture(t);
  const plan = await preflightRuntimeInputs(42, f.root, f.services);
  assert.deepEqual(f.downloads, [50, 51, 52]);
  assert.deepEqual(plan.managed, managed);
  assert.equal(plan.managedArtifact.id, 49);
  const result = await fetchVerifiedRuntime(plan, 'darwin-x64', join(f.root, 'verified'), f.services);
  assert.equal(await readFile(result.input, 'utf8'), 'test runtime darwin-x64');
  assert.deepEqual(f.downloads, [50, 51, 52, 51]);
  f.published[1] = { ...f.published[1], digest: 'sha256:' + '0'.repeat(64) };
  await assert.rejects(fetchVerifiedRuntime(plan, 'darwin-x64', join(f.root, 'changed'), f.services), /changed since preflight/);
  await assert.rejects(stat(join(f.root, 'changed')), { code: 'ENOENT' });
});

test('tester authenticates the signing plan and fetches only the Windows input', async t => {
  const f = await fixture(t);
  const plan = await preflightRuntimeInputs(42, f.root, f.services);
  const signing = { ...runtimes, id: 43, run_attempt: 1 };
  const run = { runId: signing.id, attempt: signing.run_attempt, repositoryId: host.id };
  const target = 'win32-x64';
  const catalogTrustSha256 = 'c'.repeat(64);
  const bytes = Buffer.from('packed Windows runtime');
  const declaration = { archiveUrl: archiveUrl(source.daemon, target), bytes: bytes.length,
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') };
  await writeFile(join(f.root, 'runtime.tgz'), bytes);
  await writeFile(join(f.root, 'runtime.json'), JSON.stringify(windowsRuntimeReceipt(plan, catalogTrustSha256, declaration)));
  const zip = join(f.root, 'signed-windows.zip');
  if (process.platform === 'win32') execFileSync(archiveTar, ['-acf', zip, 'runtime.json', 'runtime.tgz'], { cwd: f.root });
  else execFileSync('zip', ['-q', zip, 'runtime.json', 'runtime.tgz'], { cwd: f.root });
  const packed = artifact(signing, 53, 'desktop-windows-runtime-43-1', await readFile(zip));
  const windowsJob = { head_sha: source.commit, started_at: '2027-01-01T00:00:00Z', completed_at: '2027-01-01T00:03:00Z' };
  const services = {
    get(endpoint) {
      if (endpoint === 'actions/runs/43/artifacts?per_page=100') return { total_count: 1, artifacts: [packed] };
      if (endpoint === 'actions/artifacts/53') return { created_at: '2027-01-01T00:02:00Z' };
      return f.services.get(endpoint);
    },
    async download(item, file) {
      assert.equal(item.id, 53);
      f.downloads.push(item.id);
      await copyFile(zip, file);
    },
  };
  const args = { source, run, catalogTrustSha256, work: f.root, windowsJob };
  f.downloads.length = 0;
  await assert.rejects(fetchWindowsRuntime({ ...args, windowsJob: { ...windowsJob, head_sha: source.tree } }, services),
    /outside the exact signing job/);
  assert.deepEqual(f.downloads, []);
  const digest = packed.digest;
  packed.digest = 'sha256:' + '0'.repeat(64);
  await assert.rejects(fetchWindowsRuntime(args, services), /ZIP SHA-256/);
  packed.digest = digest;
  await assert.rejects(fetchWindowsRuntime({ ...args, catalogTrustSha256: 'd'.repeat(64) }, services), /catalog trust/);
  f.downloads.length = 0;
  const verified = await fetchWindowsRuntime(args, services);
  assert.deepEqual(verified.plan, plan);
  assert.deepEqual(await readFile(verified.runtime.output), bytes);
  const fetched = await fetchVerifiedRuntime(verified.plan, target, join(f.root, 'tester-input'), f.services);
  assert.equal(await readFile(fetched.input, 'utf8'), 'test runtime win32-x64');
  assert.deepEqual(f.downloads, [53, 52]);

  for (const [index, change] of [
    [0, { id: 70 }],
    [1, { digest: 'sha256:' + '0'.repeat(64) }],
    [2, { size_in_bytes: f.published[2].size_in_bytes + 1 }],
  ]) {
    const original = f.published[index];
    f.published[index] = { ...original, ...change };
    await assert.rejects(fetchVerifiedRuntime(verified.plan, target, join(f.root, 'substituted'), f.services),
      /changed since preflight/);
    f.published[index] = original;
  }
  await assert.rejects(fetchVerifiedRuntime(verified.plan, target, join(f.root, 'different-attempt'), {
    ...f.services, get: endpoint => endpoint === 'actions/runs/42' ? { ...runtimes, run_attempt: 3 } : f.services.get(endpoint),
  }), /one immutable artifact/);
  await assert.rejects(fetchVerifiedRuntime(verified.plan, target, join(f.root, 'bad-approval'), {
    ...f.services, checkApproval: () => 39,
  }), /Desktop approval differs/);
  assert.deepEqual(f.downloads, [53, 52]);
});

test('rejects failed or rerun workflows and invalid artifact metadata before downloading anything', async t => {
  const f = await fixture(t);
  for (const change of [{ conclusion: 'failure' }, { run_attempt: 3 }, { path: managedWorkflow }, { head_sha: source.tree }]) {
    const get = endpoint => endpoint === 'actions/runs/42' ? { ...runtimes, ...change } : f.services.get(endpoint);
    await assert.rejects(preflightRuntimeInputs(42, f.root, { ...f.services, get }), /successful|one immutable artifact/);
  }
  f.published[2].workflow_run.id = 41;
  await assert.rejects(preflightRuntimeInputs(42, f.root, f.services), /another workflow run/);
  assert.deepEqual(f.downloads, []);
});

test('rejects mixed managed sources, wrong platform, mismatched digests and lost desktop approval', async t => {
  const f = await fixture(t);
  await f.put('win32-x64', receipt => ({ ...receipt, managed: { ...receipt.managed, runId: 39 } }));
  await assert.rejects(preflightRuntimeInputs(42, f.root, f.services), /one managed source/);
  await f.put('win32-x64', receipt => ({ ...receipt, archive: { ...receipt.archive, platform: 'darwin-arm64' } }));
  await assert.rejects(preflightRuntimeInputs(42, f.root, f.services), /expected platform/);
  await f.put('win32-x64', receipt => receipt, true);
  await assert.rejects(preflightRuntimeInputs(42, f.root, f.services), /tarball SHA-256/);
  await f.put('win32-x64');
  await assert.rejects(preflightRuntimeInputs(42, f.root, { ...f.services, checkApproval: () => 39 }), /Desktop approval differs/);
  f.published[2].digest = 'sha256:' + '0'.repeat(64);
  await assert.rejects(preflightRuntimeInputs(42, f.root, f.services), /ZIP SHA-256/);
});
