import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeObservation, observationName, verifyNativeObservations } from '../scripts/desktop-release/native-acceptance-aggregation.mjs';

const time = minute => new Date(Date.UTC(2026, 11, 30, 18, minute)).toISOString();
const digest = character => 'sha256:' + character.repeat(64);

function fixture(windows = false) {
  const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), parents: ['c'.repeat(40)], version: '0.8.0', daemon: '0.21.0' };
  const inputs = { catalogRun: 33, catalogSha256: 'd'.repeat(64), plan: { prereleaseRun: 9 } };
  const target = windows ? 'windows-x64' : 'macos-arm64';
  const context = { run: 41, attempt: 1, job: 4, target, platform: windows ? 'win32' : 'darwin', arch: windows ? 'x64' : 'arm64',
    repositoryId: 6, startedAt: Date.parse(time(12)) };
  const candidate = { installer: { path: 'Lucidity-Code-0.8.0-darwin-arm64.dmg', sha512: Buffer.alloc(64).toString('base64') },
    installerZipDigest: digest('e'), releaseId: 'fixture-client', daemonSetupSha256: 'f'.repeat(64) };
  if (windows) candidate.installer.path = 'Lucidity-Build-0.8.0-windows-x64.exe';
  const windowsBaseline = windows ? { run: 8, artifactId: 9, artifactDigest: digest('b') } : undefined;
  const jobs = [], artifacts = [], receipts = new Map(), metadata = {};
  const owner = { login: 'owner', id: 3 };
  const approval = { state: 'approved', user: owner, environments: [] };
  const replies = {
    'actions/runs/41/attempts/1/jobs?per_page=100': { jobs },
    'actions/runs/41/artifacts?per_page=100': { artifacts },
    'actions/runs/41/approvals': [approval],
  };
  for (const [index, scenario] of ['fresh', 'upgrade'].entries()) {
    const interval = (start, end) => ({ status: 'completed', conclusion: 'success',
      started_at: time(start), completed_at: time(end) });
    const job = index + 1, artifact = 10 + job, id = 20 + job;
    const environment = `desktop-native-${scenario}-${target}`;
    approval.environments.push({ id, name: environment });
    replies[`environments/${environment}`] = {
      id, deployment_branch_policy: { custom_branch_policies: true },
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: owner }] }],
    };
    replies[`environments/${environment}/deployment-branch-policies`] = {
      total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }],
    };
    jobs.push({ id: job, name: `Native observation (${target}, ${scenario})`, run_attempt: 1,
      runner_group_name: 'GitHub Actions', labels: [windows ? 'windows-latest' : 'macos-26'], ...interval(1, 11), steps: [
        { name: 'Observe real Desktop pairing and clean up', number: 2, ...interval(2, 8) },
        { name: 'Upload the completed native observation', number: 3, ...interval(9, 10) },
      ] });
    artifacts.push({ id: artifact, name: observationName(context, scenario), expired: false,
      digest: digest('a'), size_in_bytes: 1024, workflow_run: {
        id: context.run, head_sha: source.commit, head_branch: 'main',
        repository_id: context.repositoryId, head_repository_id: context.repositoryId,
      } });
    replies[`actions/artifacts/${artifact}`] = metadata[scenario] = { created_at: time(9) };
    receipts.set(artifact, nativeObservation({ source, inputs, candidate, context: { ...context, job },
      windowsBaseline: scenario === 'upgrade' ? windowsBaseline : undefined }, scenario));
  }
  const reads = [];
  const options = { source, inputs, context, candidate, windowsBaseline, activationFinished: Date.parse(time(0)),
    releaseOwner: owner.login, get: path => replies[path], async readObservation(artifact, filename) {
      assert.equal(filename, 'observation.json');
      reads.push(artifact.name);
      return receipts.get(artifact.id);
    } };
  return { options, jobs, artifacts, receipts, metadata, approval, reads };
}

test('aggregation verifies both exact same-run observations without emitting a fixture receipt', async () => {
  const { options, reads } = fixture();
  assert.equal(await verifyNativeObservations(options), undefined);
  assert.deepEqual(reads, ['desktop-native-observation-41-1-macos-arm64-fresh',
    'desktop-native-observation-41-1-macos-arm64-upgrade']);
});

test('Windows aggregation requires the same approved readiness baseline on upgrade only', async () => {
  const { options, reads, receipts } = fixture(true);
  assert.equal(await verifyNativeObservations(options), undefined);
  assert.deepEqual(reads, ['desktop-native-observation-41-1-windows-x64-fresh', 'desktop-native-observation-41-1-windows-x64-upgrade']);
  await assert.rejects(verifyNativeObservations({ ...options, windowsBaseline: undefined }), /reviewed baseline/);
  const upgrade = receipts.get(12);
  receipts.set(12, { ...upgrade, windowsBaseline: { ...upgrade.windowsBaseline, run: 19 } });
  await assert.rejects(verifyNativeObservations(options), /upgrade observation differs/);
  receipts.set(12, upgrade);
  receipts.get(11).windowsBaseline = options.windowsBaseline;
  await assert.rejects(verifyNativeObservations(options), /fresh observation differs/);
});

test('aggregation rejects missing, restarted or untrusted jobs and late uploads', async t => {
  for (const [label, change, expected] of [
    ['missing job', f => f.jobs.pop(), /Expected one upgrade observation job/],
    ['duplicate job', f => f.jobs.push(f.jobs[0]), /Expected one fresh observation job/],
    ['second attempt', f => { f.options.context.attempt = 2; }, /original hosted native/],
    ['restarted job', f => { f.jobs[1].run_attempt = 2; }, /wrong attempt/],
    ['wrong runner', f => { f.jobs[1].labels = ['macos-26-intel']; }, /wrong attempt, runner/],
    ['failed job', f => { f.jobs[1].conclusion = 'failure'; }, /successful upgrade observation job/],
    ['failed cleanup', f => { f.jobs[1].steps[0].conclusion = 'failure'; }, /pairing and clean up/],
    ['pending upload', f => { f.jobs[1].steps[1].status = 'in_progress'; }, /successful Upload/],
    ['rejected approval', f => { f.approval.state = 'rejected'; }, /must approve/],
    ['activation too late', f => { f.options.activationFinished = Date.parse(time(1)); }, /chronology/],
    ['job ends after aggregation starts', f => { f.jobs[1].completed_at = time(13); }, /chronology/],
    ['upload before observation ends', f => { f.jobs[1].steps[1].started_at = time(7); }, /must follow/],
    ['late artifact', f => { f.metadata.upgrade.created_at = time(11); }, /outside its upload step/],
  ]) await t.test(label, async () => {
    const input = fixture();
    change(input);
    await assert.rejects(verifyNativeObservations(input.options), expected);
  });
});

test('aggregation forbids replayed artifacts or any partial or mismatched observation', async t => {
  for (const [label, change, expected] of [
    ['missing artifact', f => f.artifacts.pop(), /Expected one immutable artifact/],
    ['replayed artifact', f => { f.artifacts[1].workflow_run.id = 40; }, /another workflow run/],
    ['duplicate artifact ID', f => { f.artifacts[1].id = f.artifacts[0].id; }, /reused/],
    ['expired artifact', f => { f.artifacts[1].expired = true; }, /another workflow run/],
    ['fixture flag', f => { f.receipts.get(12).fixture = true; }, /upgrade observation differs/],
    ['reused record', f => f.receipts.set(12, f.receipts.get(11)), /upgrade observation differs/],
    ['wrong source tree', f => { f.receipts.get(12).source = { ...f.options.source, tree: 'other' }; }, /upgrade observation differs/],
    ['changed catalog envelope', f => { f.receipts.get(12).catalogSha256 = 'a'.repeat(64); }, /upgrade observation differs/],
    ['different plan', f => { f.receipts.get(12).planSha256 = 'a'.repeat(64); }, /upgrade observation differs/],
    ['different staged ZIP', f => { f.receipts.get(12).installerZipDigest = digest('b'); }, /upgrade observation differs/],
    ['different installed seal', f => { f.receipts.get(12).installedDaemonSeal = 'a'.repeat(64); }, /upgrade observation differs/],
    ['missing retention', f => { delete f.receipts.get(12).checks.profileRetained; }, /upgrade observation differs/],
    ['false cleanup', f => { f.receipts.get(12).checks.cleanup = false; }, /upgrade observation differs/],
  ]) await t.test(label, async () => {
    const input = fixture();
    change(input);
    await assert.rejects(verifyNativeObservations(input.options), expected);
  });
});
