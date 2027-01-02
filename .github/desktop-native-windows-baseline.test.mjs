import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifyWindowsBaseline, withWindowsBaselineInstaller } from '../scripts/desktop-release/native-windows-baseline.mjs';
import { repository } from '../scripts/prerelease/verify.mjs';

const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40) };
const keysSha256 = 'c'.repeat(64);
const time = minute => Date.UTC(2026, 11, 30, 18, minute);
const iso = minute => new Date(time(minute)).toISOString();
const name = 'Lucidity-Build-0.7.2-windows-x64.exe';
const bytes = Buffer.from('synthetic installer for the observer contract');
const installer = { name, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') };

function fixture() {
  const run = { runId: 40, attempt: 1, repositoryId: 8 };
  const repo = { full_name: repository, id: run.repositoryId };
  const baselineWorkflow = '.github/workflows/desktop-windows-baseline.yml';
  const meta = { id: run.runId, path: baselineWorkflow, event: 'workflow_dispatch', run_attempt: 1,
    status: 'completed', conclusion: 'success', head_branch: 'main', head_sha: source.commit, repository: repo, head_repository: repo };
  const workflow = { source, prereleaseRunId: 7, run, buildJobId: 41 };
  const job = (id, start, end, step) => ({ id, status: 'completed', conclusion: 'success', runner_group_name: 'GitHub Actions',
    started_at: iso(start), completed_at: iso(end), steps: [{ name: step, status: 'completed', conclusion: 'success' }] });
  const built = job(41, 0, 4, 'Check installer digests and packed setup seal');
  const checked = job(42, 4, 8, 'Verify the exact ZIP, install its EXE and check the setup seal');
  const build = { workflow, catalogKeysSha256: keysSha256, installer, releaseId: 'fixture-baseline-release',
    baseline: { version: '0.7.2' }, release: { version: '0.19.2', runtimeArchives: { 'win32-x64': { bytes: 10 } } },
    seal: { manifestSha256: 'd'.repeat(64), archiveSha256: 'e'.repeat(64) } };
  const zip = (id, artifactName) => ({ id, name: artifactName, expired: false, digest: 'sha256:' + keysSha256, size_in_bytes: 1024,
    workflow_run: { id: run.runId, head_branch: 'main', head_sha: source.commit,
      repository_id: repo.id, head_repository_id: repo.id } });
  const asset = zip(43, 'desktop-windows-baseline-40-1');
  const evidence = zip(44, 'desktop-windows-baseline-evidence-40-1');
  const receipt = { build, verifyJobId: checked.id, installed: { signedOut: true },
    artifact: { id: asset.id, name: asset.name, digest: asset.digest, size: asset.size_in_bytes } };
  const routes = { 'actions/runs/40': meta, 'actions/runs/40/artifacts?per_page=100': { artifacts: [asset, evidence] },
    'actions/artifacts/43': { created_at: iso(3) }, 'actions/artifacts/44': { created_at: iso(7) } };
  const contract = {
    baselineWorkflow, baselineEntries: ['build.json', name], maxBaselineZip: 4096,
    baselineArtifactName: id => `desktop-windows-baseline-${id}-1`,
    baselineJobs(get, id, candidate, options) {
      assert.equal(get(`actions/runs/${id}`), meta);
      assert.equal(candidate, source);
      assert.deepEqual(options, { complete: true });
      return { run, build: built, verify: checked };
    },
    verifyBaselineBuild(record, expected) {
      assert.deepEqual(record.workflow, expected, 'The build belongs to another approval');
      return record;
    },
    verifyBaselineReceipt(record, expected) {
      assert.deepEqual(record, expected, 'The independent baseline evidence differs');
      assert.equal(record.installed.signedOut, true, 'The baseline install check did not pass');
    },
    verifyBaselineInstaller(path, checked) {
      assert.equal(path.endsWith(name), true);
      assert.equal(checked, installer);
    },
  };
  const options = { get: route => routes[route], source, runId: run.runId, prereleaseRun: 7, keysSha256, before: time(9),
    async readProof(artifact, file) {
      assert.equal(artifact.id, evidence.id);
      assert.equal(file, 'receipt.json');
      return receipt;
    } };
  return { options, contract, meta, build, built, checked, asset, evidence, routes, receipt };
}

test('the official Windows stage binds source approval, both jobs, both ZIPs and both setup digests', async () => {
  const f = fixture();
  const stage = await verifyWindowsBaseline(f.options, { load: async () => f.contract });
  assert.deepEqual(stage.reference, { run: 40, artifactId: 43, artifactDigest: f.asset.digest,
    evidenceId: 44, evidenceDigest: f.evidence.digest, releaseId: f.build.releaseId, seal: f.build.seal });
});

test('Windows baseline input rejects rehearsals, mixed attempts and partial staging', async t => {
  for (const [label, change, expected] of [
    ['PR rehearsal', f => { f.meta.event = 'pull_request'; }, /exact main/],
    ['rerun', f => { f.meta.run_attempt = 2; }, /original official/],
    ['wrong approval', f => { f.options.prereleaseRun = 9; }, /another approval/],
    ['wrong key map', f => { f.options.keysSha256 = 'f'.repeat(64); }, /key map/],
    ['failed seal check', f => { f.checked.steps[0].conclusion = 'failure'; }, /official Windows baseline job/],
    ['late baseline', f => { f.options.before = time(7); }, /finish before native readiness/],
    ['rehearsal artifact', f => { f.asset.name = 'desktop-windows-baseline-rehearsal-40-1'; }, /one immutable artifact/],
    ['replayed evidence', f => { f.evidence.workflow_run.id = 39; }, /another workflow run/],
    ['late upload', f => { f.routes['actions/artifacts/44'].created_at = iso(9); }, /outside its hosted job/],
    ['missing install', f => { f.receipt.installed.signedOut = false; }, /install check did not pass/],
  ]) await t.test(label, async () => {
    const f = fixture();
    change(f);
    await assert.rejects(verifyWindowsBaseline(f.options, { load: async () => f.contract }), expected);
  });
});

test('installed baseline reads the exact signed daemon declaration and the complete official setup seal', async t => {
  const f = fixture();
  const stage = await verifyWindowsBaseline(f.options, { load: async () => f.contract });
  const directory = await mkdtemp(join(tmpdir(), 'native-windows-baseline-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const keys = { fixture: 'fixture public key' };
  const catalog = { schema: 2, distributionPaused: false, withdrawnVersions: [], daemons: [{ artifact: f.build.release }],
    clients: [{ id: f.build.releaseId, platform: 'windows', appVersion: '0.7.2', recommendedDaemon: '0.19.2', supported: true, protocols: [1] }] };
  let opened = 0;
  const deps = {
    load: async () => f.contract,
    async open(artifact, _zip, entries) {
      opened++;
      assert.equal(artifact, stage.artifact);
      assert.equal(entries, f.contract.baselineEntries);
      return { json: () => f.build, async extract(entry, path, size) {
        assert.equal(entry, name);
        assert.equal(size, bytes.length);
        await writeFile(path, bytes);
      } };
    },
    async verifyInstalled(input) {
      assert.deepEqual(input, { resources: 'installed-resources', target: 'windows-x64', expectedSeal: f.build.seal.manifestSha256,
        archiveSha256: f.build.seal.archiveSha256, release: f.build.release, keys });
      return input.expectedSeal;
    },
  };
  const input = { directory, stage, catalog, keys, catalogDaemonSupported: () => true };
  await withWindowsBaselineInstaller(input, async baseline => {
    assert.equal(baseline.daemon, '0.19.2');
    assert.equal(await baseline.verifyInstalled('installed-resources'), f.build.seal.manifestSha256);
  }, deps);
  assert.deepEqual(await readdir(directory), []);
  for (const bad of [
    { ...input, catalog: { ...catalog, clients: [] } },
    { ...input, catalog: { ...catalog, daemons: [{ artifact: { ...f.build.release, bytes: 11 } }] } },
    { ...input, catalogDaemonSupported: () => false },
  ]) await assert.rejects(withWindowsBaselineInstaller(bad, () => assert.fail('unreviewed predecessor'), deps), /baseline|unsupported release/);
  assert.equal(opened, 1);
});
