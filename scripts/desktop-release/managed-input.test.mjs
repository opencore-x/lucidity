import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { archiveTar } from './archive-tools.mjs';
import { fetchManagedInput, producerIdentity, stageManagedInput } from './managed-input.mjs';

const repository = 'opencore-x/lucidity';
const workflow = '.github/workflows/desktop-managed-input.yml';
const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), daemon: '0.19.0' };
const run = { id: 123, run_attempt: 2, repository: { id: 789, full_name: repository },
  head_repository: { id: 789, full_name: repository }, path: workflow, head_branch: 'main', head_sha: source.commit,
  status: 'completed', conclusion: 'success', event: 'workflow_dispatch' };
const rawIdentity = { runId: run.id, attempt: run.run_attempt };
const prereleaseRunId = 321;
const sha256 = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-managed-input-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const packed = join(root, 'packed');
  const archiveFilename = `opencorelabs-lucidity-${source.daemon}.tgz`;
  mkdirSync(packed);
  mkdirSync(join(root, 'package'));
  const name = '@opencorelabs/lucidity';
  writeFileSync(join(root, 'package', 'package.json'), JSON.stringify({
    name, version: source.daemon, engines: { node: '>=22.13.0' }, lucidityUpdate: { protocol: 1, stateEpoch: 1 },
  }));
  const archive = join(packed, archiveFilename);
  execFileSync(archiveTar, ['-czf', archive, '-C', root, 'package']);
  const bytes = readFileSync(archive);
  const report = { name, version: source.daemon, filename: archiveFilename, size: bytes.length,
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
    source: { commit: source.commit, tree: source.tree, dirty: false } };
  const reportPath = join(packed, 'pack-report.json');
  writeFileSync(reportPath, JSON.stringify(report));
  const npmCli = join(root, 'npm-cli.js');
  writeFileSync(npmCli, '');
  const stage = join(root, 'stage');
  const stageArgs = { source, run: rawIdentity, prereleaseRunId, packed, directory: stage };
  return { root, stage, stageArgs, report, reportPath, bytes, npmCli, archive };
}

function fetchFixture(t) {
  const f = fixture(t);
  const receipt = stageManagedInput(f.stageArgs);
  const artifactId = 456;
  const zip = join(f.root, 'artifact.zip');
  const zipped = (...files) => {
    rmSync(zip, { force: true });
    if (process.platform === 'win32') execFileSync(archiveTar, ['-acf', zip, ...files], { cwd: f.stage });
    else execFileSync('zip', ['-q', zip, ...files], { cwd: f.stage });
    return readFileSync(zip);
  };
  const bytes = zipped('managed.tgz', 'source.json');
  const artifact = { id: artifactId, name: 'desktop-managed-input-123-2', expired: false,
    size_in_bytes: bytes.length, digest: sha256(bytes), workflow_run: {
      id: run.id, head_sha: source.commit, head_branch: 'main', repository_id: 789, head_repository_id: 789,
    } };
  const args = { runId: String(run.id), artifactId: String(artifactId), npmCli: f.npmCli, directory: join(f.root, 'consumer') };
  const listed = { total_count: 1, artifacts: [artifact] };
  const services = { readCheckout: () => source, checkMain: () => {},
    checkApproval: () => prereleaseRunId,
    get: endpoint => {
      if (endpoint === `actions/runs/${run.id}`) return run;
      if (endpoint === `actions/runs/${run.id}/artifacts?per_page=100`) return listed;
      assert.equal(endpoint, `actions/artifacts/${artifactId}`);
      return artifact;
    },
    download: id => { assert.equal(id, artifactId); return bytes; },
  };
  const replaceZip = (replacement) => {
    artifact.size_in_bytes = replacement.length;
    artifact.digest = sha256(replacement);
    services.download = () => replacement;
  };
  return { ...f, artifact, args, services, receipt, zipped, replaceZip, listed };
}

test('only the exact repository main workflow can stage a managed input', () => {
  const env = { GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: source.commit, GITHUB_WORKFLOW_SHA: source.commit,
    GITHUB_WORKFLOW_REF: `${repository}/${workflow}@refs/heads/main`, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2' };
  assert.deepEqual(producerIdentity(source, env), rawIdentity);
  for (const changes of [
    { GITHUB_REPOSITORY: 'other/lucidity' }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REF: 'refs/heads/dev' },
    { GITHUB_WORKFLOW_SHA: source.tree }, { GITHUB_WORKFLOW_REF: `${repository}/other.yml@refs/heads/main` },
  ]) assert.throws(() => producerIdentity(source, { ...env, ...changes }), /on main/);
});

test('a managed archive must match a clean pack report for the same commit and tree', (t) => {
  const f = fixture(t);
  for (const report of [
    { ...f.report, source: { ...f.report.source, dirty: true } },
    { ...f.report, source: { ...f.report.source, tree: source.commit } },
    { ...f.report, integrity: 'sha512-stale' },
  ]) {
    writeFileSync(f.reportPath, JSON.stringify(report));
    assert.throws(() => stageManagedInput(f.stageArgs), /different source|differs from its pack report/);
    assert.equal(existsSync(f.stage), false);
  }
});

test('the verified workflow artifact produces the exact daemon preparation config', (t) => {
  const { args, services, receipt, bytes } = fetchFixture(t);
  const config = fetchManagedInput(args, services);
  assert.deepEqual(config, { archive: join(args.directory, 'managed.tgz'), release: {
    version: source.daemon, archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.19.0.tgz',
    bytes: bytes.length, integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
    platforms: ['darwin-arm64', 'darwin-x64', 'win32-x64'], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1,
  }, npmCli: args.npmCli });
  assert.deepEqual(JSON.parse(readFileSync(join(args.directory, 'prepare-release-build.json'), 'utf8')), config);
  assert.deepEqual(JSON.parse(readFileSync(join(args.directory, 'source.json'), 'utf8')), receipt);
  assert.deepEqual(readFileSync(config.archive), bytes);
  assert.throws(() => fetchManagedInput(args, services), /EEXIST/);
  assert.deepEqual(readFileSync(config.archive), bytes);
});

test('a different or failed run and a stale, expired or unrelated artifact stop before download', (t) => {
  const { args, services, artifact } = fetchFixture(t);
  for (const runChanges of [
    { event: 'pull_request' }, { path: '.github/workflows/npm-package.yml' }, { head_sha: source.tree },
    { conclusion: 'failure' }, { head_repository: { full_name: 'other/lucidity', id: 1 } },
  ]) {
    const get = () => ({ ...run, ...runChanges });
    assert.throws(() => fetchManagedInput(args, { ...services, get }), /successful managed-input workflow/);
  }
  for (const artifactChanges of [
    { name: 'desktop-managed-input-123-1' }, { expired: true }, { digest: null },
    { workflow_run: { ...artifact.workflow_run, id: 124 } },
  ]) {
    const get = endpoint => endpoint.startsWith('actions/runs/') ? run : { ...artifact, ...artifactChanges };
    assert.throws(() => fetchManagedInput(args, { ...services, get,
      download: () => assert.fail('Must reject unauthenticated artifact metadata before downloading') }), /workflow run|artifact digest/);
  }
  assert.equal(existsSync(args.directory), false);
});

test('resolves only a unique managed artifact for the live attempt before downloading', (t) => {
  const { args, services, artifact, listed, receipt } = fetchFixture(t);
  const { artifactId, ...automatic } = args;
  const stale = { ...artifact, id: 455, name: 'desktop-managed-input-123-1' };
  for (const listing of [
    { total_count: 2, artifacts: [artifact] },
    { total_count: 1, artifacts: [stale] },
    { total_count: 2, artifacts: [artifact, { ...artifact, id: 457 }] },
    { total_count: 1, artifacts: [{ ...artifact, workflow_run: { ...artifact.workflow_run, head_sha: source.tree } }] },
  ]) {
    Object.assign(listed, listing);
    assert.throws(() => fetchManagedInput(automatic, { ...services,
      download: () => assert.fail('Must reject the listing before downloading') }), /Incomplete|one immutable|workflow run/);
  }
  Object.assign(listed, { total_count: 2, artifacts: [stale, artifact] });
  const downloads = [];
  fetchManagedInput(automatic, { ...services, download: id => {
    downloads.push(id);
    return services.download(id);
  } });
  assert.deepEqual(downloads, [Number(artifactId)]);
  assert.deepEqual(JSON.parse(readFileSync(join(args.directory, 'source.json'), 'utf8')), receipt);
});

test('rejects a changed artifact ZIP, wrong approval, extra files, and a changed source receipt or payload', (t) => {
  const { args, services, receipt, stage, zipped, replaceZip } = fetchFixture(t);
  assert.throws(() => fetchManagedInput(args, { ...services, download: () => Buffer.from('changed') }), /ZIP differs/);
  assert.throws(() => fetchManagedInput(args, { ...services, checkApproval: () => 322 }), /approval differs/);

  writeFileSync(join(stage, 'unexpected'), 'extra');
  replaceZip(zipped('managed.tgz', 'source.json', 'unexpected'));
  assert.throws(() => fetchManagedInput(args, services), /Unexpected files/);

  writeFileSync(join(stage, 'source.json'), JSON.stringify({ ...receipt, tree: source.commit }));
  replaceZip(zipped('managed.tgz', 'source.json'));
  assert.throws(() => fetchManagedInput(args, services), /receipt differs/);

  writeFileSync(join(stage, 'source.json'), JSON.stringify(receipt));
  const archive = join(stage, 'managed.tgz');
  const changed = readFileSync(archive);
  // The gzip OS field can change without changing the payload or archive size.
  changed[9] ^= 1;
  writeFileSync(archive, changed);
  replaceZip(zipped('managed.tgz', 'source.json'));
  assert.throws(() => fetchManagedInput(args, services), /receipt differs/);
  assert.equal(existsSync(args.directory), false);
});
