import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import worker, { activate } from '../infra/daemon-updates/catalog-worker.mjs';
import { catalogOrigin, catalogPath, envelope, sha256 } from '../infra/daemon-updates/activate-internal-catalog.mjs';
import { runTitle } from '../scripts/daemon-archives/verify.mjs';
import { distributionWorkflow, extendCatalog, locateInputs, readCatalogs, readPlan, requireDistributionRun,
  requireOwnerApproval, verifyPublicEvidence, verifyWindowsEvidence, activateOrigin } from '../scripts/desktop-release/hosted-distribution.mjs';
import { repository } from '../scripts/prerelease/verify.mjs';
import { activateBaselineCatalog, baselineCatalogWorkflow, preflightBaselineCatalog } from '../scripts/desktop-release/windows-baseline-catalog.mjs';
import { baselineReleaseId } from '../scripts/desktop-release/windows-baseline-receipt.mjs';
import { windowsBaseline as baselineSource } from '../scripts/desktop-release/windows-baseline-source.mjs';
import { activationReceipt, nativeAcceptanceWorkflow, nativeIdentity, nativeObservation, nativeTargets, observationName,
  readinessReceipt, requireNativeAcceptanceWorkflow, verifyFreshObservation, verifyNativeReadiness, verifyPostCatalogAcceptance } from '../scripts/desktop-release/native-acceptance.mjs';

const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), version: '0.8.0', daemon: '0.20.0' };
const repo = { id: 7, full_name: repository };
const compatibility = { clientProtocols: [1], serverProtocols: [1], features: [] };
const oldClient = { id: 'mac-previous', platform: 'macos', generation: 3, supported: true };
const prior = {
  schema: 2, channel: 'internal', sequence: 11, distributionPaused: false, minimumVersion: '0.17.0',
  issuedAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-01-25T00:00:00.000Z',
  withdrawnVersions: ['0.18.0'], serverProtocols: [1], rollout: { percent: 25, salt: 'early' },
  clients: [oldClient], daemons: [{ artifact: { version: '0.19.0' }, ...compatibility }],
};
const now = Date.parse('2026-01-25T00:00:00.000Z');
const release = { version: source.daemon, runtimeArchives: {
  'darwin-arm64': { archiveUrl: 'https://example.com/test.tgz', bytes: 37, integrity: 'fixture' },
} };
const clients = [
  { releaseId: 'macos-arm64-setup-1', platform: 'macos', version: source.version, protocols: [1] },
  { releaseId: 'macos-x64-setup-2', platform: 'macos', version: source.version, protocols: [1] },
  { releaseId: 'windows-x64-setup-3', platform: 'windows', version: source.version, protocols: [1] },
];
const hash = 'a'.repeat(64);
const digest = 'sha256:' + hash;
const windowsBaseline = { run: 418, artifactId: 106, artifactDigest: digest, evidenceId: 107, evidenceDigest: digest,
  releaseId: 'baseline-fixture', seal: { manifestSha256: hash, archiveSha256: hash } };
const plan = {
  signingRun: 401, windowsRun: 402, prereleaseRun: 400, archiveVerificationRun: 403,
  nativeReadinessRun: 419,
  keysSha256: hash, previousSha256: hash, compatibility, macNotes: 'Mac release', windowsNotes: 'Unsigned Windows tester',
  installerDigests: { mac: digest, windows: digest },
};

test('the workflow keeps credentials and write access behind separate main-only approvals', async () => {
  const yaml = (await readFile(new URL('workflows/desktop-hosted-distribution.yml', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  assert.match(yaml, /^on:\n  workflow_dispatch:/m);
  assert.match(yaml, /NATIVE_FRESH_RUN_ID: \$\{\{ inputs.native_fresh_run_id \}\}/);
  assert.match(yaml, /NATIVE_UPGRADE_RUN_ID: \$\{\{ inputs.native_upgrade_run_id \}\}/);
  assert.match(yaml, /^    if: .*github\.ref == 'refs\/heads\/main' && github\.sha == inputs\.commit$/m);
  const [preflight, catalog, publish] = yaml.split('\njobs:\n')[1].split(/\n(?=  [a-z]+:\n)/);
  assert.doesNotMatch(preflight, /environment:|secrets\.|contents: write/);
  assert.match(catalog, /needs: preflight\n    if: inputs.phase == 'catalog'\n    environment: desktop-catalog/);
  assert.match(catalog, /secrets\.DESKTOP_CATALOG_SIGNING_KEY/);
  assert.match(catalog, /secrets\.DESKTOP_CATALOG_WRITE_TOKEN/);
  assert.doesNotMatch(yaml, /CATALOG_SSH|KNOWN_HOSTS/);
  assert.match(catalog, /CHECKED_READINESS_SHA256: \$\{\{ needs.preflight.outputs.readiness_sha256 \}\}/);
  assert.match(catalog, /desktop-catalog-\$\{\{ github.run_id \}\}-\$\{\{ github.run_attempt \}\}/);
  assert.doesNotMatch(catalog, /contents: write/);
  assert.match(publish, /needs: preflight\n    if: inputs.phase == 'publish'\n    environment: desktop-publication/);
  assert.match(publish, /CHECKED_EVIDENCE_SHA256: \$\{\{ needs.preflight.outputs.evidence_sha256 \}\}/);
  assert.match(publish, /contents: write/);
  assert.doesNotMatch(publish, /secrets\./);
  for (const job of [preflight, catalog, publish]) {
    assert.match(job, /runs-on: ubuntu-latest/);
    assert.match(job, /uses: actions\/checkout@[^\n]+\n        with:\n          ref: \$\{\{ github.sha \}\}\n          fetch-depth: 2\n/);
  }
});

test('release input pins reviewed bytes and exact main workflow identity', () => {
  assert.deepEqual(readPlan(JSON.stringify(plan)), plan);
  assert.throws(() => readPlan(JSON.stringify({ ...plan, installerDigests: { ...plan.installerDigests, mac: '' } })));
  assert.throws(() => readPlan(JSON.stringify({ ...plan, nativeAcceptance: { evidence: 'https://lucidity.build/task/test' } })));
  const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
    GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: source.commit, RELEASE_COMMIT: source.commit, GITHUB_WORKFLOW_SHA: source.commit,
    GITHUB_WORKFLOW_REF: `${repository}/${distributionWorkflow}@refs/heads/main`, GITHUB_RUN_ATTEMPT: '1' };
  requireDistributionRun(source, env);
  for (const changed of [
    { GITHUB_REF: 'refs/heads/dev', GITHUB_WORKFLOW_REF: `${repository}/${distributionWorkflow}@refs/heads/dev` },
    { RELEASE_COMMIT: source.tree }, { GITHUB_RUN_ATTEMPT: '2' },
  ])
    assert.throws(() => requireDistributionRun(source, { ...env, ...changed }), /fresh Desktop/);
});

test('each protected stage requires the named owner and exact environment record', () => {
  const environment = 'desktop-publication', owner = 'release-owner';
  const ownerAccount = { login: owner, id: 731 };
  const policy = { id: 61, deployment_branch_policy: { custom_branch_policies: true },
    protection_rules: [{ type: 'required_reviewers', prevent_self_review: false,
      reviewers: [{ type: 'User', reviewer: ownerAccount }] }] };
  const approvals = [{ state: 'approved', user: ownerAccount, environments: [{ id: 61, name: environment }] }];
  const map = {
    [`environments/${environment}`]: policy,
    [`environments/${environment}/deployment-branch-policies`]: { total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] },
    'actions/runs/66/approvals': approvals,
  };
  const get = route => map[route];
  requireOwnerApproval(get, undefined, environment, owner);
  requireOwnerApproval(get, 66, environment, owner);
  const branch = map[`environments/${environment}/deployment-branch-policies`].branch_policies[0];
  branch.name = 'dev';
  assert.throws(() => requireOwnerApproval(get, 66, environment, owner), /main only/);
  branch.name = 'main';
  policy.protection_rules[0].prevent_self_review = true;
  requireOwnerApproval(get, 66, environment, owner);
  assert.throws(() => requireOwnerApproval(get, 66, environment, 'other'), /sole reviewer/);
  approvals[0].user = { login: 'other-admin', id: 17 };
  assert.throws(() => requireOwnerApproval(get, 66, environment, owner), /must approve/);
  approvals[0].user = { login: owner, id: 17 };
  assert.throws(() => requireOwnerApproval(get, 66, environment, owner), /must approve/);
  approvals[0].user = ownerAccount;
  approvals[0].state = 'rejected';
  assert.throws(() => requireOwnerApproval(get, 66, environment, owner), /must approve/);
  approvals[0].state = 'approved';
  approvals[0].environments[0].name = 'desktop-catalog';
  assert.throws(() => requireOwnerApproval(get, 66, environment, owner), /must approve/);
  approvals.length = 0;
  assert.throws(() => requireOwnerApproval(get, 66, environment, owner), /must approve/);
  policy.protection_rules = [];
  assert.throws(() => requireOwnerApproval(get, 66, environment, owner), /sole reviewer/);
});

function workflowRun(id, path, head = source.commit) {
  return { id, path, event: 'workflow_dispatch', head_branch: 'main', head_sha: head,
    run_attempt: 2, status: 'completed', conclusion: 'success', repository: repo, head_repository: repo };
}

test('one review can approve all three targets, but each target needs its own environment in the record', () => {
  const owner = { login: 'release-owner', id: 731 };
  const environments = nativeTargets.map(([target], i) => ({ name: `desktop-native-${target}`, id: 60 + i }));
  const grouped = { state: 'approved', user: owner, environments: [...environments] };
  const approvals = [grouped];
  const get = route => {
    if (route === 'actions/runs/66/approvals') return approvals;
    if (route.endsWith('/deployment-branch-policies')) return { total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] };
    const { id } = environments.find(({ name }) => route === `environments/${name}`);
    return { id, deployment_branch_policy: { custom_branch_policies: true },
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: owner }] }] };
  };
  for (const { name } of environments) requireOwnerApproval(get, 66, name, owner.login);
  const last = grouped.environments.pop();
  assert.throws(() => requireOwnerApproval(get, 66, last.name, owner.login), /must approve/);
  approvals.unshift({ ...grouped, environments: [last] });
  for (const { name } of environments) requireOwnerApproval(get, 66, name, owner.login);
});

function postCatalogFixture() {
  const catalogRunId = 420, freshRunId = 421, upgradeRunId = 422;
  const activation = { ...workflowRun(catalogRunId, distributionWorkflow), run_attempt: 1 };
  const runs = [plan.nativeReadinessRun, freshRunId, upgradeRunId].map(id => ({
    ...workflowRun(id, nativeAcceptanceWorkflow), run_attempt: 1,
  }));
  const at = minute => new Date(now + minute * 60_000).toISOString();
  const job = (id, name, label, start, end) => ({ id, name, run_attempt: 1, status: 'completed',
    conclusion: 'success', labels: [label], runner_group_name: 'GitHub Actions', started_at: at(start), completed_at: at(end) });
  const artifact = (id, name, run) => ({ id, name, expired: false, digest, size_in_bytes: 1048,
    workflow_run: { id: run.id, head_branch: 'main', head_sha: source.commit, repository_id: repo.id, head_repository_id: repo.id } });
  const catalogSha256 = 'c'.repeat(64);
  const artifacts = { mac: { digest }, windows: { digest: 'sha256:' + 'b'.repeat(64) }, runtime: { digest } };
  const catalogArtifact = artifact(110, 'desktop-catalog-420-1', activation);
  const records = new Map([[110, activationReceipt({ source, plan, artifacts, run: 420, catalogSha256 })]]);
  const routes = {
    [`contents/${nativeAcceptanceWorkflow}?ref=${source.commit}`]: { type: 'file', sha: source.tree },
    'actions/runs/420': activation,
    'actions/runs/420/attempts/1/jobs?per_page=100': { jobs: [job(490, 'Sign and activate the internal catalog', 'ubuntu-latest', 0, 10)] },
    'actions/runs/420/artifacts?per_page=100': { artifacts: [catalogArtifact] },
    'actions/artifacts/110': { created_at: at(9) },
  };
  const targets = nativeTargets.map(([target, label, platform, arch], i) => {
    const identity = nativeIdentity({ user: `user_${target}`, account: `account-${target}` });
    const client = { ...clients[i], arch, daemonSetupSha256: hash,
      files: [{ path: i === 2 ? 'installer.exe' : 'installer.dmg', sha512: 'installer-checksum' }] };
    const candidate = { installer: client.files[0], installerZipDigest: (i === 2 ? artifacts.windows : artifacts.mac).digest,
      releaseId: client.releaseId, daemonSetupSha256: client.daemonSetupSha256 };
    return { target, label, platform, arch, identity, client, candidate };
  });
  const phases = ['readiness', 'fresh', 'upgrade'].map((phase, phaseIndex) => {
    const run = runs[phaseIndex];
    const start = [-50, 11, 52][phaseIndex];
    const jobs = [], uploaded = [];
    for (const [i, { target, label, platform, arch, identity, candidate }] of targets.entries()) {
      const first = start + i;
      const isReadiness = phase === 'readiness';
      const item = job(500 + phaseIndex * 10 + i, isReadiness ? `Native readiness (${target})` :
        `Native observation (${target}, ${phase})`, label, first, first + 9);
      if (!isReadiness) item.steps = [
        { ...job(1, 'Observe real Desktop pairing and clean up', label, first + 1, first + 6), number: 7 },
        { ...job(2, 'Upload the completed native observation', label, first + 7, first + 8), number: 8 },
      ];
      jobs.push(item);
      const context = { run: run.id, attempt: 1, job: item.id, target, platform, arch };
      const id = 111 + phaseIndex * 10 + i;
      const name = isReadiness ? `desktop-native-readiness-${run.id}-1-${target}` : observationName(context, phase);
      uploaded.push(artifact(id, name, run));
      const baseline = platform === 'win32' ? structuredClone(windowsBaseline) : undefined;
      const inputs = { plan, catalogRun: catalogRunId, catalogSha256 };
      records.set(id, isReadiness
        ? readinessReceipt({ source, catalogSha256: plan.previousSha256, ...context, identity, windowsBaseline: baseline })
        : nativeObservation({ source, inputs, context, candidate: structuredClone(candidate), identity,
          ...(phase === 'upgrade' && { windowsBaseline: baseline, fresh: { run: freshRunId, id: 121 + i, digest } }),
        }, phase));
      routes[`actions/artifacts/${id}`] = { created_at: at(first + 7) };
    }
    routes[`actions/runs/${run.id}`] = run;
    routes[`actions/runs/${run.id}/attempts/1/jobs?per_page=100`] = { jobs };
    routes[`actions/runs/${run.id}/artifacts?per_page=100`] = { artifacts: uploaded };
    return { jobs, uploaded };
  });
  const [readiness, fresh, upgrade] = phases;
  const approvals = [];
  const input = {
    get: key => routes[key],
    readProof: ({ id }, file) => {
      assert.equal(file, id === 110 ? 'catalog.json' : id < 120 ? 'acceptance.json' : 'observation.json');
      return records.get(id);
    },
    verifyCatalogApproval: id => assert.equal(id, 420),
    verifyNativeApproval: (id, target) => approvals.push([id, target]),
    verifyBaseline: id => {
      assert.equal(id, 418);
      return { reference: structuredClone(windowsBaseline) };
    },
    source, plan, artifacts, clients: targets.map(item => item.client), catalogRunId, freshRunId, upgradeRunId, catalogSha256,
  };
  return { records, routes, readiness, fresh, upgrade, input, targets, approvals, at };
}

test('publication accepts overlapping jobs within each phase and verifies all six approvals and observations', async () => {
  const { input, approvals, routes, readiness, fresh, upgrade } = postCatalogFixture();
  for (const { jobs } of [readiness, fresh, upgrade]) {
    assert(Date.parse(jobs[2].started_at) < Date.parse(jobs[0].completed_at));
  }
  const proof = await verifyPostCatalogAcceptance(input);
  assert.equal(proof.catalog.id, 110);
  assert.deepEqual(proof.readiness.map(item => item.id), [111, 112, 113]);
  assert.deepEqual(proof.native.map(item => item.id), [121, 122, 123, 131, 132, 133]);
  assert.deepEqual(approvals, [419, 421, 422].flatMap(id => nativeTargets.map(([target]) => [id, target])));
  delete routes[`contents/${nativeAcceptanceWorkflow}?ref=${source.commit}`];
  assert.throws(() => requireNativeAcceptanceWorkflow(input.get, source), /no usable hosted/);
});

test('upgrade waits for all fresh jobs and verifies its own fresh proof before sign-in', async () => {
  const { input, targets: [platform], fresh, at } = postCatalogFixture();
  const options = { ...input, ...platform, after: now + 10 * 60_000, before: Date.parse(at(52)),
    inputs: { plan, catalogRun: input.catalogRunId, catalogSha256: input.catalogSha256 } };
  assert.deepEqual(await verifyFreshObservation(options, 421), { run: 421, id: 121, digest });
  await assert.rejects(verifyFreshObservation({ ...options, before: Date.parse(at(21)) }, 421), /must finish before upgrade/);
  fresh.jobs[2].conclusion = 'skipped';
  await assert.rejects(verifyFreshObservation(options, 421), /Invalid hosted job.*windows-x64/);
  fresh.jobs[2].conclusion = 'success';
  fresh.jobs[0].steps[0].conclusion = 'failure';
  await assert.rejects(verifyFreshObservation(options, 421), /successful Observe/);
});

test('publication rejects missing, replayed, unordered or mismatched evidence', async t => {
  for (const [label, change, failure] of [
    ['missing fresh run', f => { f.input.freshRunId = ''; }, /ID/],
    ['same fresh and upgrade run', f => { f.input.upgradeRunId = 421; }, /separate completed/],
    ['catalog approval', f => { f.input.verifyCatalogApproval = () => { throw Error('missing owner approval'); }; }, /owner approval/],
    ['catalog digest', f => { f.input.catalogSha256 = 'b'.repeat(64); }, /Catalog receipt does not match/],
    ['old plan', f => { f.records.get(110).planSha256 = hash; }, /Catalog receipt does not match/],
    ['late catalog receipt', f => { f.routes['actions/artifacts/110'].created_at = f.at(11); }, /outside its hosted job/],
    ['catalog retry', f => { f.routes['actions/runs/420'].run_attempt = 2; }, /original catalog activation/],
    ['fresh retry', f => { f.routes['actions/runs/421'].run_attempt = 2; }, /original Desktop native run/],
    ['different candidate', f => { f.routes['actions/runs/421'].head_sha = source.tree; }, /exact main/],
    ['different workflow', f => { f.routes['actions/runs/421'].path = distributionWorkflow; }, /exact main/],
    ['fresh before activation', f => { f.fresh.jobs[0].started_at = f.at(9); }, /job chronology/],
    ['upgrade while another target is still fresh', f => { f.upgrade.jobs[0].started_at = f.at(21); }, /job chronology/],
    ['custom runner', f => { f.fresh.jobs[1].runner_group_name = 'Custom'; }, /Invalid hosted job/],
    ['wrong runner', f => { f.fresh.jobs[1].labels = ['macos-26']; }, /Invalid hosted job/],
    ['skipped upgrade', f => { f.upgrade.jobs[2].conclusion = 'skipped'; }, /Invalid hosted job/],
    ['missing Windows upgrade', f => { f.upgrade.jobs.pop(); }, /Expected one hosted job: Native observation/],
    ['duplicate job', f => { f.upgrade.jobs[0].id = f.fresh.jobs[0].id; f.records.get(131).job = f.upgrade.jobs[0].id; }, /job or artifact was reused/],
    ['failed cleanup', f => { f.records.get(121).checks.cleanup = false; }, /fresh observation differs/],
    ['observation step failed', f => { f.fresh.jobs[0].steps[0].conclusion = 'failure'; }, /successful Observe/],
    ['upload before cleanup', f => { f.fresh.jobs[0].steps[1].started_at = f.at(12); }, /upload must follow/],
    ['expired ZIP', f => { f.fresh.uploaded[0].expired = true; }, /Artifact belongs/],
    ['ZIP after upload', f => { f.routes['actions/artifacts/121'].created_at = f.at(20); }, /outside its hosted job/],
    ['missing receipt', f => { f.records.delete(121); }, /fresh observation differs/],
    ['mixed catalog', f => { f.records.get(121).catalogSha256 = hash; }, /fresh observation differs/],
    ['changed installer', f => { f.records.get(122).installer.sha512 = hash; }, /fresh observation differs/],
    ['wrong ZIP', f => { f.records.get(123).installerZipDigest = digest; }, /fresh observation differs/],
    ['mixed attempt', f => { f.records.get(123).attempt = 2; }, /fresh observation differs/],
    ['mixed fresh run', f => { f.records.get(133).fresh.run = 499; }, /upgrade observation differs/],
    ['mixed fresh artifact', f => { f.records.get(133).fresh.id = 122; }, /upgrade observation differs/],
    ['fresh digest changed', f => { f.fresh.uploaded[2].digest = 'sha256:' + 'd'.repeat(64); }, /upgrade observation differs/],
    ['changed disposable identity', f => { f.records.get(131).identity = f.records.get(122).identity; }, /upgrade observation differs/],
    ['retention failed', f => { f.records.get(133).checks.profileRetained = false; }, /upgrade observation differs/],
    ['wrong upgrade baseline', f => { f.records.get(133).windowsBaseline.evidenceId++; }, /upgrade observation differs/],
    ['readiness baseline missing', f => { delete f.records.get(113).windowsBaseline; }, /numeric GitHub ID/],
    ['readiness baseline substituted', f => { f.records.get(113).windowsBaseline.artifactId++; }, /reviewed predecessor/],
    ['readiness too late', f => { f.readiness.jobs[2].completed_at = f.at(1); }, /finish before catalog activation/],
    ['approval belongs to another phase', f => { f.input.verifyNativeApproval = id => assert.notEqual(id, 422, 'missing upgrade approval'); }, /missing upgrade approval/],
  ]) await t.test(label, async () => {
    const fixture = postCatalogFixture();
    change(fixture);
    await assert.rejects(verifyPostCatalogAcceptance(fixture.input), failure);
  });
});

test('readiness requires all three approved, separate and cleaned-up disposable accounts', async () => {
  const f = postCatalogFixture();
  const readiness = { ...f.input, predecessor: hash, readinessRunId: 419 };
  assert.deepEqual((await verifyNativeReadiness(readiness)).map(item => item.id), [111, 112, 113]);
  await assert.rejects(verifyNativeReadiness({ ...readiness, readinessRunId: 421 }), /Expected one hosted job: Native readiness/);
  await assert.rejects(verifyNativeReadiness({ ...readiness, predecessor: source.tree }), /reviewed predecessor/);
  const windows = f.records.get(113);
  windows.checks.cleanup = false;
  await assert.rejects(verifyNativeReadiness(readiness), /windows-x64/);
  windows.checks.cleanup = true;
  windows.identity.accountSha256 = f.records.get(112).identity.accountSha256;
  await assert.rejects(verifyNativeReadiness(readiness), /separate disposable identities/);
  f.readiness.jobs.pop();
  await assert.rejects(verifyNativeReadiness(readiness), /Expected one hosted job: Native readiness/);
});

test('installer handoffs require exact completed attempts and the reviewed ZIPs', () => {
  const signing = workflowRun(401, '.github/workflows/desktop-hosted-signing.yml');
  const windows = workflowRun(402, '.github/workflows/desktop-windows-tester.yml');
  const artifact = (id, name, run) => ({ id, name: `${name}-${run.id}-2`, expired: false, digest, size_in_bytes: 1048,
    workflow_run: { id: run.id, head_branch: 'main', head_sha: source.commit, repository_id: repo.id, head_repository_id: repo.id } });
  const mac = artifact(111, 'desktop-signed-installers', signing);
  const runtime = artifact(112, 'desktop-runtime-release', signing);
  runtime.size_in_bytes = 3.5 * 1024 ** 3;
  const app = artifact(113, 'desktop-windows-tester-assets', windows);
  const evidence = artifact(114, 'desktop-windows-tester-evidence', windows);
  const routes = {
    'actions/runs/401': signing, 'actions/runs/402': windows,
    'actions/runs/401/artifacts?per_page=100': { artifacts: [mac, runtime] },
    'actions/runs/402/artifacts?per_page=100': { artifacts: [app, evidence] },
  };
  const get = path => routes[path];
  const artifacts = locateInputs(get, source, plan);
  assert.equal(artifacts.runtime.size, runtime.size_in_bytes);
  const receipt = { daemonSetupSha256: hash };
  const smoke = { platform: 'win32', arch: 'x64', signInGate: true, connection: { auth: 'signed-out' } };
  const staging = { source, signingRun: artifacts.run, prereleaseRunId: 400, catalogTrustSha256: hash,
    runtimeReleaseArtifact: artifacts.runtime, manifestSha256: hash, installedSignedOut: true };
  verifyWindowsEvidence(staging, receipt, smoke, source, plan, artifacts);
  assert.throws(() => verifyWindowsEvidence({ ...staging, runtimeReleaseArtifact: artifacts.mac }, receipt, smoke, source, plan, artifacts), /different runtime/);
  assert.throws(() => verifyWindowsEvidence(staging, receipt, { ...smoke, signInGate: false }, source, plan, artifacts), /native Windows/);
  runtime.size_in_bytes = 4 * 1024 ** 3 + 1;
  assert.throws(() => locateInputs(get, source, plan), /Invalid artifact ZIP size/);
  runtime.size_in_bytes = artifacts.runtime.size;
  app.digest = 'sha256:' + 'b'.repeat(64);
  assert.throws(() => locateInputs(get, source, plan), /reviewed installer digest/);
  windows.status = 'in_progress';
  assert.throws(() => locateInputs(get, source, plan), /successful/);
});

test('archive proof belongs to the exact declarations, verifier source, attempt and hosted job', () => {
  const run = { ...workflowRun(403, '.github/workflows/verify-daemon-archives.yml', 'c'.repeat(40)),
    head_branch: 'dev', display_title: runTitle(release.version, release.runtimeArchives) };
  const job = { name: 'SHA-512 of the public files', conclusion: 'success', run_attempt: 2, labels: ['ubuntu-latest'] };
  let code = source.tree;
  const get = path => {
    if (path === 'actions/runs/403') return run;
    if (path === 'actions/runs/403/attempts/2/jobs') return { jobs: [job] };
    return { sha: path.endsWith(run.head_sha) ? code : source.tree };
  };
  verifyPublicEvidence(get, source, 403, release);
  assert.throws(() => verifyPublicEvidence(get, source, 403, { ...release, version: '0.21.0' }), /exact runtime matrix/);
  code = 'f'.repeat(40);
  assert.throws(() => verifyPublicEvidence(get, source, 403, release), /source differs/);
  code = source.tree;
  job.run_attempt = 1;
  assert.throws(() => verifyPublicEvidence(get, source, 403, release), /did not pass/);
});

test('enrollment appends platform generations, preserves policy, and retries without a new sequence', () => {
  const next = extendCatalog(prior, release, compatibility, clients, now);
  assert.equal(next.sequence, prior.sequence + 1);
  assert.deepEqual(next.withdrawnVersions, prior.withdrawnVersions);
  assert.deepEqual(next.rollout, prior.rollout);
  assert.deepEqual(next.clients[0], oldClient);
  assert.deepEqual(next.clients.slice(1).map(client => client.generation), [4, 5, 1]);
  assert.equal(extendCatalog(next, release, compatibility, clients, now), next);
  assert.throws(() => extendCatalog({ ...prior, distributionPaused: true }, release, compatibility, clients, now), /paused/);
  assert.throws(() => extendCatalog(next, { ...release, integrity: 'changed' }, compatibility, clients, now), /another declaration/);
});

function memoryBucket(before) {
  const objects = new Map([['internal.json', before]]);
  return {
    objects,
    async get(name) {
      const raw = objects.get(name);
      if (raw === undefined) return null;
      return { etag: sha256(raw), size: Buffer.byteLength(raw), arrayBuffer: () => new Response(raw).arrayBuffer() };
    },
    async put(name, raw, { onlyIf }) {
      if (name === 'internal.json') {
        if (onlyIf.etagMatches !== sha256(objects.get(name))) return null;
      } else {
        assert.equal(onlyIf.get('If-None-Match'), '*');
        if (objects.has(name)) return null;
      }
      objects.set(name, raw);
      return { etag: sha256(raw) };
    },
  };
}

test('R2 verifies signatures, preserves policy and backs up before conditional replacement', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keys = { fixture: publicKey.export({ type: 'spki', format: 'pem' }) };
  const make = catalog => {
    const payload = Buffer.from(JSON.stringify(catalog));
    return JSON.stringify({ keyId: 'fixture', payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64') });
  };
  const before = make(prior);
  const next = extendCatalog(prior, release, compatibility, clients, now);
  const raw = make(next), expected = sha256(before);
  const request = { keys, expected, raw, now };
  const bucket = memoryBucket(before);
  await assert.rejects(activate(bucket, { ...request, raw: make({ ...next, clients: [] }) }), /retire/);
  await assert.rejects(activate(bucket, { ...request, raw: make({ ...next, withdrawnVersions: [] }) }), /policy/);
  await assert.rejects(activate(bucket, { ...request, raw: JSON.stringify({ ...JSON.parse(raw), signature: '' }) }), /signature/);
  await assert.rejects(activate(bucket, { ...request, expected: hash }), /changed since preflight/);
  assert.equal(bucket.objects.get('internal.json'), before);
  await assert.rejects(activate(bucket, { ...request, now: now + 31 * 86400_000 }), /validity/);
  const conflict = memoryBucket(before);
  conflict.objects.set('backups/' + expected + '.json', 'corrupt');
  await assert.rejects(activate(conflict, request), /Backup mismatch/);
  assert.equal(conflict.objects.get('internal.json'), before);
  const results = await Promise.allSettled([activate(bucket, request), activate(bucket, {
    ...request, raw: make({ ...next, issuedAt: new Date(now + 1000).toISOString() }),
  })]);
  assert.equal(results[0].value, sha256(raw));
  assert.match(results[1].reason.message, /Concurrent/);
  assert.equal(await activate(bucket, request), sha256(raw));
  assert.equal(bucket.objects.get('internal.json'), raw);
  assert.equal(bucket.objects.get('backups/' + expected + '.json'), before);
});

const catalogResponse = raw => new Response(raw, { headers: { 'X-Lucidity-Catalog': 'r2-v1', 'Cache-Control': 'no-store' } });

test('both public API hosts and the Worker must serve identical direct bounded bytes', async () => {
  const same = async () => catalogResponse('catalog');
  await assert.rejects(readCatalogs(async () => new Response('catalog')), /has not switched/);
  assert.equal(await readCatalogs(same), 'catalog');
  await assert.rejects(readCatalogs(async url => catalogResponse(url)), /disagree/);
  await assert.rejects(readCatalogs(async () => new Response('x', { status: 302 })), /unavailable/);
  await assert.rejects(readCatalogs(async () => new Response('x'.repeat(129 * 1024))), /size limit/);
});

function catalogTransport() {
  const token = 'a'.repeat(64);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  function signed(sequence) {
    const payload = Buffer.from(JSON.stringify({ ...prior, sequence, issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 3600000).toISOString() }));
    return JSON.stringify({ keyId: 'fixture', payload: payload.toString('base64'),
      signature: sign(null, payload, privateKey).toString('base64') }) + '\n';
  }
  const before = signed(1), raw = signed(2);
  const keys = { fixture: publicKey.export({ type: 'spki', format: 'pem' }) };
  const env = { CATALOG: memoryBucket(before), CATALOG_WRITE_TOKEN: token, CATALOG_PUBLIC_KEYS: JSON.stringify(keys) };
  const send = (target, options) => worker.fetch(new Request(target, options), env);
  const read = () => readCatalogs(send);
  const verify = live => envelope(live, keys);
  return { before, raw, token, send, read, verify };
}

test('only an authorized activation can write and only the public envelope can be read', async () => {
  const { before, raw, token, send, read, verify } = catalogTransport();
  const url = catalogOrigin;
  const activateWith = (value, guard = () => {}, transport = send) =>
    activateOrigin(sha256(before), raw, { DESKTOP_CATALOG_WRITE_TOKEN: value }, guard, { send: transport, read, verify });
  await assert.rejects(activateWith('b'.repeat(64)), /rejected \(HTTP 403\)/);
  await assert.rejects(activateWith(token, () => { throw Error('stale approval'); }), /stale approval/);
  await assert.rejects(activateWith(token, undefined, async () => new Response('wrong')), /exact signed/);
  assert.equal(await (await send(url + catalogPath)).text(), before);
  await activateWith(token, undefined, (endpoint, options) => {
    assert.equal(endpoint, url + '/activate');
    assert.equal(options.redirect, 'manual');
    return send(endpoint, options);
  });
  const response = await send(url + catalogPath);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(await response.text(), raw);
  assert.equal((await send(url + '/backups/' + sha256(before) + '.json')).status, 404);
  assert.equal((await send(url + '/activate', { method: 'POST', body: 'x'.repeat(262145),
    headers: { authorization: 'Bearer ' + token } })).status, 413);
  await assert.rejects(readCatalogs(async target => catalogResponse(target.startsWith(url) ? raw : before)), /disagree/);
});

test('activation sends one POST and only confirms a lost response with the exact live signed bytes', async t => {
  for (const [scenario, expected] of [
    ['normal response'], ['lost response'], ['lost body'],
    ['failed write', /exact signed catalog/], ['stale route', /disagree/], ['cached route', /bypass caching/],
    ['unavailable route', /unavailable/], ['malformed route', /encoded data/], ['invalid signature', /Invalid catalog signature/],
    ['expired approval', /stale approval/], ['changed main', /main changed/], ['explicit rejection', /HTTP 409/],
    ['redirect', /HTTP 302/], ['wrong digest', /did not confirm/], ['pre-write error', /checkout changed/],
  ]) await t.test(scenario, async () => {
    const { before, raw, token, send, verify } = catalogTransport();
    let posts = 0, guards = 0, verified = 0;
    const reads = [];
    const guard = () => {
      guards++;
      if (scenario === 'pre-write error') throw Error('checkout changed');
      if (scenario === 'expired approval' && guards === 2) throw Error('stale approval');
      if (scenario === 'changed main' && guards === 2) throw Error('main changed');
    };
    const run = activateOrigin(sha256(before), raw, { DESKTOP_CATALOG_WRITE_TOKEN: token }, guard, {
      async send(url, options) {
        posts++;
        assert.equal(options.method, 'POST');
        assert.deepEqual(JSON.parse(options.body), { expected: sha256(before), raw });
        if (scenario === 'failed write') throw Error('socket closed before the write');
        const response = await send(url, options);
        assert.equal(response.status, 200);
        if (scenario === 'normal response') return response;
        if (scenario === 'explicit rejection') return new Response(null, { status: 409 });
        if (scenario === 'redirect') return Response.redirect(catalogOrigin + '/other');
        if (scenario === 'wrong digest') return new Response('wrong');
        if (scenario === 'lost body') return new Response(new ReadableStream({ start: controller => controller.error(Error('body lost')) }));
        throw Error('socket closed after commit');
      },
      read: () => readCatalogs(async (url, options) => {
        reads.push(url);
        assert.equal(options.cache, 'no-store');
        if (url.startsWith(catalogOrigin)) {
          if (scenario === 'stale route') return catalogResponse(before);
          if (scenario === 'cached route') return new Response(raw, { headers: {
            'X-Lucidity-Catalog': 'r2-v1', 'Cache-Control': 'max-age=60, x-no-store',
          } });
          if (scenario === 'unavailable route') return new Response(null, { status: 503 });
          if (scenario === 'malformed route') return new Response(Uint8Array.of(0xff), { headers: catalogResponse(raw).headers });
        }
        return send(url, options);
      }),
      verify(live) {
        verified++;
        verify(scenario === 'invalid signature' ? live.replace(/"signature":"[^"]+"/, '"signature":""') : live);
      },
    });
    if (expected) await assert.rejects(run, expected);
    else await run;
    assert.equal(posts, scenario === 'pre-write error' ? 0 : 1);
    const explicitFailure = ['explicit rejection', 'redirect', 'wrong digest', 'pre-write error'].includes(scenario);
    assert.deepEqual(reads, explicitFailure ? [] : ['https://api.lucidity.build', 'https://api.lucidity.my', catalogOrigin].map(url => url + catalogPath));
    const recheckedRelease = !expected || ['expired approval', 'changed main'].includes(scenario);
    assert.equal(verified, recheckedRelease || scenario === 'invalid signature' ? 1 : 0);
    assert.equal(guards, recheckedRelease ? 2 : 1);
  });
});

test('the Windows baseline returns a receipt after a lost response only with live bytes and current approval', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keys = { fixture: publicKey.export({ type: 'spki', format: 'pem' }) };
  const signCatalog = manifest => {
    const bytes = Buffer.from(JSON.stringify(manifest));
    return JSON.stringify({ keyId: 'fixture', payload: bytes.toString('base64'), signature: sign(null, bytes, privateKey).toString('base64') });
  };
  const before = signCatalog({ ...prior, daemons: [{ artifact: { version: '0.19.0', platforms: ['win32-x64'] }, ...compatibility }] });
  const previousSha256 = sha256(before), keyJson = JSON.stringify(keys), keysSha256 = sha256(keyJson);
  const seal = { manifestSha256: 'd'.repeat(64) };
  const baseline = { version: baselineSource.daemonVersion, platforms: ['win32-x64'], runtimeArchives: { 'win32-x64': {} } };
  const build = { baseline: baselineSource, release: baseline, releaseId: baselineReleaseId(seal), seal, catalogKeysSha256: keysSha256 };
  const owner = { login: 'release-owner', id: 7 };
  const environment = { name: 'desktop-catalog', id: 61 };
  const archiveRun = { ...workflowRun(42, '.github/workflows/verify-daemon-archives.yml'), run_attempt: 1,
    head_branch: 'dev', display_title: runTitle(baseline.version, baseline.runtimeArchives) };
  const token = 'a'.repeat(64);
  const directory = await mkdtemp(join(tmpdir(), 'baseline-activation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const revoked of [false, true]) await t.test(revoked ? 'approval changes' : 'approval stays current', async () => {
    const env = { RUNNER_TEMP: directory, GITHUB_JOB: 'preflight', GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted',
      RUNNER_OS: 'Linux', GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
      GITHUB_SHA: source.commit, RELEASE_COMMIT: source.commit, GITHUB_WORKFLOW_SHA: source.commit, GITHUB_RUN_ATTEMPT: '1',
      GITHUB_WORKFLOW_REF: `${repository}/${baselineCatalogWorkflow}@refs/heads/main`, GITHUB_RUN_ID: '66',
      BASELINE_CATALOG_PLAN: JSON.stringify({ archiveVerificationRun: 42, baselineArtifact: 43, baselineEvidence: 44,
        baselineRun: 40, prereleaseRun: 7, previousSha256, keysSha256 }), DESKTOP_CATALOG_PUBLIC_KEYS: keyJson,
      DESKTOP_RELEASE_OWNER: owner.login, DESKTOP_CATALOG_WRITE_TOKEN: token,
      DESKTOP_CATALOG_SIGNING_KEY: 'fixture', DESKTOP_CATALOG_KEY_ID: 'fixture' };
    const bucket = memoryBucket(before);
    let posts = 0, postReads = 0;
    const services = {
      get(route) {
        if (route.startsWith('contents/')) return { sha: source.tree };
        return {
          'actions/runs/42': archiveRun,
          'actions/runs/42/attempts/1/jobs': { jobs: [{ name: 'SHA-512 of the public files', conclusion: 'success', run_attempt: 1, labels: ['ubuntu-latest'] }] },
          'environments/desktop-catalog': { id: environment.id, deployment_branch_policy: { custom_branch_policies: true },
            protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: owner }] }] },
          'environments/desktop-catalog/deployment-branch-policies': { total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] },
          'actions/runs/66/approvals': [{ state: revoked && posts ? 'rejected' : 'approved', user: owner, environments: [environment] }],
        }[route];
      },
      readCheckout: () => source, checkMain() {}, checkApproval() {}, parseCatalog: value => value,
      catalogDaemonSupported: () => true, verifyManifest: value => ({ manifest: envelope(value, keys) }), signCatalog,
      stageBaseline: async () => ({ build, release: baseline, paths: {} }),
      readLive: () => readCatalogs(async () => {
        if (posts) postReads++;
        return catalogResponse(bucket.objects.get('internal.json'));
      }),
      activate: (expected, signed, env, guard, options) => activateOrigin(expected, signed, env, guard, {
        ...options, async send(url, input) {
          posts++;
          const response = await worker.fetch(new Request(url, input), { CATALOG: bucket, CATALOG_WRITE_TOKEN: token, CATALOG_PUBLIC_KEYS: keyJson });
          assert.equal(response.status, 200);
          throw Error('response lost');
        },
      }),
    };
    const { proof } = await preflightBaselineCatalog(env, services);
    const activation = activateBaselineCatalog({ ...env, GITHUB_JOB: 'catalog', CHECKED_BASELINE: proof }, services);
    if (revoked) await assert.rejects(activation, /release owner must approve desktop-catalog/);
    else assert.deepEqual(await activation, { catalogSha256: sha256(bucket.objects.get('internal.json')),
      sequence: prior.sequence + 1, releaseId: build.releaseId });
    assert.equal(posts, 1);
    assert.equal(postReads, 3);
  });
});
