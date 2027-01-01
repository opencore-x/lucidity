import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import worker, { activate } from '../infra/daemon-updates/catalog-worker.mjs';
import { catalogPath, sha256 } from '../infra/daemon-updates/activate-internal-catalog.mjs';
import { runTitle } from '../scripts/daemon-archives/verify.mjs';
import { distributionWorkflow, extendCatalog, locateInputs, readCatalogs, readPlan, requireDistributionRun,
  requireOwnerApproval, verifyPublicEvidence, verifyWindowsEvidence, activateOrigin } from '../scripts/desktop-release/hosted-distribution.mjs';
import { repository } from '../scripts/prerelease/verify.mjs';
import { acceptanceReceipt, activationReceipt, nativeAcceptanceWorkflow, readinessReceipt, requireNativeAcceptanceWorkflow,
  verifyNativeReadiness, verifyPostCatalogAcceptance } from '../scripts/desktop-release/native-acceptance.mjs';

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
  for (const changed of [{ GITHUB_REF: 'refs/heads/dev' }, { RELEASE_COMMIT: source.tree }, { GITHUB_RUN_ATTEMPT: '2' }])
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

function postCatalogFixture() {
  const catalogRunId = 420, acceptanceRunId = 421;
  const activation = { ...workflowRun(catalogRunId, distributionWorkflow), run_attempt: 1 };
  const acceptance = { ...workflowRun(acceptanceRunId, nativeAcceptanceWorkflow), run_attempt: 1 };
  const readiness = { ...workflowRun(plan.nativeReadinessRun, nativeAcceptanceWorkflow), run_attempt: 1 };
  const catalogSha256 = 'c'.repeat(64);
  const artifacts = { mac: { digest }, windows: { digest: 'sha256:' + 'b'.repeat(64) }, runtime: { digest } };
  const catalogJob = { name: 'Sign and activate the internal catalog', run_attempt: 1, status: 'completed',
    conclusion: 'success', labels: ['ubuntu-latest'], runner_group_name: 'GitHub Actions',
    started_at: '2026-01-25T00:00:00Z', completed_at: '2026-01-25T00:10:00Z' };
  const nativeClients = clients.map((client, i) => ({ ...client, arch: i === 0 ? 'arm64' : 'x64',
    daemonSetupSha256: hash, files: [{ path: i === 2 ? 'installer.exe' : 'installer.dmg', sha512: 'installer-checksum' }] }));
  const jobs = nativeClients.map((client, i) => ({ ...catalogJob, id: 500 + i,
    name: `Native acceptance (${client.platform}-${client.arch})`, run_attempt: 1,
    started_at: '2026-01-25T00:11:00Z', completed_at: '2026-01-25T00:31:00Z',
    labels: [['macos-26', 'macos-26-intel', 'windows-latest'][i]] }));
  const artifact = (id, name, run) => ({ id, name, expired: false, digest, size_in_bytes: 1048,
    workflow_run: { id: run.id, head_branch: 'main', head_sha: source.commit, repository_id: repo.id, head_repository_id: repo.id } });
  const catalogArtifact = artifact(110, 'desktop-catalog-420-1', activation);
  const nativeArtifacts = nativeClients.map((client, i) =>
    artifact(111 + i, `desktop-native-acceptance-421-1-${client.platform}-${client.arch}`, acceptance));
  const readinessJob = { ...jobs[2], id: 503, name: 'Native readiness (windows-x64)',
    started_at: '2026-01-24T22:00:00Z', completed_at: '2026-01-24T22:15:00Z' };
  const readinessArtifact = artifact(114, 'desktop-native-readiness-419-1-windows-x64', readiness);
  const records = new Map([[catalogArtifact.id, activationReceipt({ source, plan, artifacts, run: 420, catalogSha256 })]]);
  records.set(readinessArtifact.id, readinessReceipt({ source, catalogSha256: plan.previousSha256,
    run: readiness.id, attempt: 1, job: readinessJob.id, target: 'windows-x64', platform: 'win32', arch: 'x64',
    windowsBaseline: structuredClone(windowsBaseline) }));
  for (const [i, client] of nativeClients.entries()) {
    records.set(nativeArtifacts[i].id, {
      schema: 1, source: structuredClone(source), catalogRun: 420, catalogSha256, run: 421, attempt: 1,
      job: jobs[i].id, target: client.platform + '-' + client.arch, platform: i === 2 ? 'win32' : 'darwin',
      arch: client.arch, installer: structuredClone(client.files[0]),
      installerZipDigest: i === 2 ? artifacts.windows.digest : artifacts.mac.digest,
      releaseId: client.releaseId, installedDaemonSeal: client.daemonSetupSha256,
      ...(i === 2 && { windowsBaseline: structuredClone(windowsBaseline) }),
      checks: { freshPairedSetup: true, inPlaceUpgrade: true, profileRetained: true, daemonDataRetained: true },
    });
  }
  const routes = {
    [`contents/${nativeAcceptanceWorkflow}?ref=${source.commit}`]: { type: 'file', sha: source.tree },
    'actions/runs/419': readiness, 'actions/runs/420': activation, 'actions/runs/421': acceptance,
    'actions/runs/419/attempts/1/jobs?per_page=100': { jobs: [readinessJob] },
    'actions/runs/420/attempts/1/jobs?per_page=100': { jobs: [catalogJob] },
    'actions/runs/421/attempts/1/jobs?per_page=100': { jobs },
    'actions/runs/420/artifacts?per_page=100': { artifacts: [catalogArtifact] },
    'actions/runs/421/artifacts?per_page=100': { artifacts: nativeArtifacts },
    'actions/runs/419/artifacts?per_page=100': { artifacts: [readinessArtifact] },
    'actions/artifacts/114': { created_at: '2026-01-24T22:10:00Z' },
    'actions/artifacts/110': { created_at: '2026-01-25T00:09:00Z' },
    ...Object.fromEntries(nativeArtifacts.map(({ id }) => [`actions/artifacts/${id}`, { created_at: '2026-01-25T00:30:00Z' }])),
  };
  return { records, routes, jobs, nativeArtifacts, readinessJob, input: {
    get: key => routes[key],
    readProof: ({ id }, file) => {
      assert.equal(file, id === catalogArtifact.id ? 'catalog.json' : 'acceptance.json');
      return records.get(id);
    },
    verifyCatalogApproval: id => assert.equal(id, 420),
    verifyWindowsApproval: id => assert([419, 421].includes(id)),
    verifyBaseline: id => {
      assert.equal(id, 418);
      return { reference: structuredClone(windowsBaseline) };
    },
    source, plan, artifacts, clients: nativeClients, catalogRunId, acceptanceRunId, catalogSha256,
  } };
}

test('publication accepts three distinct native proofs after the exact approved catalog activation', async () => {
  const { input, nativeArtifacts, routes } = postCatalogFixture();
  const proof = await verifyPostCatalogAcceptance(input);
  assert.equal(proof.catalog.id, 110);
  assert.deepEqual(proof.native.map(item => item.id), nativeArtifacts.map(item => item.id));
  delete routes[`contents/${nativeAcceptanceWorkflow}?ref=${source.commit}`];
  assert.throws(() => requireNativeAcceptanceWorkflow(input.get, source), /no usable hosted/);
});

test('publication rejects missing, stale or mismatched native and catalog proof', async () => {
  for (const [change, failure] of [
    [f => { f.input.acceptanceRunId = ''; }, /ID/],
    [f => { f.input.verifyCatalogApproval = () => { throw Error('missing owner approval'); }; }, /owner approval/],
    [f => { f.input.catalogSha256 = 'b'.repeat(64); }, /Catalog receipt does not match/],
    [f => { f.records.get(110).planSha256 = hash; }, /Catalog receipt does not match/],
    [f => { f.routes['actions/artifacts/110'].created_at = '2026-01-25T00:10:01Z'; }, /outside its hosted job/],
    [f => { f.routes['actions/runs/420'].run_attempt = 2; }, /original catalog activation/],
    [f => { f.routes['actions/runs/421'].run_attempt = 2; }, /original Desktop native run/],
    [f => { f.routes['actions/runs/421'].head_sha = source.tree; }, /exact main/],
    [f => { f.routes['actions/runs/421'].path = distributionWorkflow; }, /exact main/],
    [f => { f.jobs[0].started_at = '2026-01-25T00:09:00Z'; }, /job chronology/],
    [f => { f.jobs[1].runner_group_name = 'Custom'; }, /Invalid hosted job/],
    [f => { f.jobs[1].labels = ['macos-26']; }, /Invalid hosted job/],
    [f => { f.jobs[2].conclusion = 'skipped'; }, /Invalid hosted job/],
    [f => { f.nativeArtifacts[0].expired = true; }, /Artifact belongs/],
    [f => { f.routes['actions/artifacts/111'].created_at = '2026-01-25T00:09:00Z'; }, /outside its hosted job/],
    [f => { f.records.delete(111); }, /does not match macos-arm64/],
    [f => { f.records.get(111).catalogSha256 = hash; }, /does not match macos-arm64/],
    [f => { f.records.get(112).installer.sha512 = hash; }, /does not match macos-x64/],
    [f => { f.records.get(113).installerZipDigest = digest; }, /does not match windows-x64/],
    [f => { f.records.get(113).attempt = 2; }, /does not match windows-x64/],
    [f => { f.records.get(113).checks.profileRetained = false; }, /does not match windows-x64/],
    [f => { f.records.get(113).windowsBaseline.evidenceId++; }, /does not match windows-x64/],
    [f => { delete f.records.get(114).windowsBaseline; }, /numeric GitHub ID/],
    [f => { f.records.get(114).windowsBaseline.artifactId++; }, /reviewed predecessor/],
    [f => { f.readinessJob.completed_at = '2026-01-25T00:00:01Z'; }, /must finish before catalog activation/],
    [f => { f.input.verifyWindowsApproval = () => { throw Error('missing readiness approval'); }; }, /missing readiness approval/],
  ]) {
    const fixture = postCatalogFixture();
    change(fixture);
    await assert.rejects(verifyPostCatalogAcceptance(fixture.input), failure);
  }
});

test('Mac producer receipts leave both release gates blocked without a successful Windows job', async () => {
  const { input, jobs, nativeArtifacts, records, routes } = postCatalogFixture();
  for (const { id } of nativeArtifacts.slice(0, 2)) {
    records.set(id, acceptanceReceipt({ ...records.get(id), repositoryId: repo.id, startedAt: now }));
  }
  await verifyPostCatalogAcceptance(input);
  delete jobs[2].conclusion;
  await assert.rejects(verifyPostCatalogAcceptance(input), /Invalid hosted job or job chronology: Native acceptance \(windows-x64\)/);
  routes['actions/runs/421'].conclusion = 'failure';
  await assert.rejects(verifyPostCatalogAcceptance(input), /Expected a successful .* on this exact main commit/);
  routes['actions/runs/421'].conclusion = 'success';
  jobs.pop();
  for (const [i, job] of jobs.entries()) {
    job.name = job.name.replace('Native acceptance', 'Native readiness');
    const artifact = nativeArtifacts[i];
    artifact.name = artifact.name.replace('desktop-native-acceptance', 'desktop-native-readiness');
    records.set(artifact.id, readinessReceipt({ ...records.get(artifact.id), catalogSha256: hash }));
  }
  const readiness = { get: input.get, readProof: input.readProof, source, predecessor: hash, readinessRunId: 421 };
  await assert.rejects(verifyNativeReadiness(readiness), /Expected one hosted job: Native readiness \(windows-x64\)/);
  routes['actions/runs/421'].run_attempt = 2;
  await assert.rejects(verifyNativeReadiness(readiness), /original Desktop native run/);
});

test('a workflow file alone cannot unlock catalog activation', async () => {
  const { input, jobs, nativeArtifacts, records } = postCatalogFixture();
  const readiness = { ...input, predecessor: hash, readinessRunId: 421 };
  requireNativeAcceptanceWorkflow(input.get, source);
  await assert.rejects(verifyNativeReadiness(readiness), /Expected one hosted job: Native readiness/);
  for (const [i, job] of jobs.entries()) {
    job.name = job.name.replace('Native acceptance', 'Native readiness');
    nativeArtifacts[i].name = nativeArtifacts[i].name.replace('desktop-native-acceptance', 'desktop-native-readiness');
    const prior = records.get(nativeArtifacts[i].id);
    const { schema, source, run, attempt, target, platform, arch } = prior;
    records.set(nativeArtifacts[i].id, { schema, source, catalogSha256: hash, run, attempt, job: job.id, target, platform, arch,
      ...(i === 2 && { windowsBaseline: prior.windowsBaseline }),
      checks: { browserSignIn: true, pairedSupportedDaemon: true, cleanup: true } });
  }
  assert.deepEqual((await verifyNativeReadiness(readiness)).map(item => item.id), nativeArtifacts.map(item => item.id));
  await assert.rejects(verifyNativeReadiness({ ...readiness, predecessor: source.tree }), /reviewed predecessor/);
  records.get(113).checks.pairedSupportedDaemon = false;
  await assert.rejects(verifyNativeReadiness(readiness), /windows-x64/);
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

test('both public API hosts must serve identical direct bounded bytes', async () => {
  const same = async () => catalogResponse('catalog');
  await assert.rejects(readCatalogs(async () => new Response('catalog')), /has not switched/);
  assert.equal(await readCatalogs(same), 'catalog');
  await assert.rejects(readCatalogs(async url => catalogResponse(url)), /disagree/);
  await assert.rejects(readCatalogs(async () => new Response('x', { status: 302 })), /unavailable/);
  await assert.rejects(readCatalogs(async () => new Response('x'.repeat(129 * 1024))), /size limit/);
});

test('only an authorized activation can write and only the public envelope can be read', async () => {
  const token = 'a'.repeat(64);
  const url = 'https://catalog.lucidity.build';
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  function signed(sequence) {
    const payload = Buffer.from(JSON.stringify({ ...prior, sequence, issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 3600000).toISOString() }));
    return JSON.stringify({ keyId: 'fixture', payload: payload.toString('base64'),
      signature: sign(null, payload, privateKey).toString('base64') }) + '\n';
  }
  const before = signed(1), raw = signed(2);
  const env = { CATALOG: memoryBucket(before), CATALOG_WRITE_TOKEN: token,
    CATALOG_PUBLIC_KEYS: JSON.stringify({ fixture: publicKey.export({ type: 'spki', format: 'pem' }) }) };
  const send = (target, options) => worker.fetch(new Request(target, options), env);
  const activateWith = (value, guard = () => {}, transport = send) =>
    activateOrigin(sha256(before), raw, { DESKTOP_CATALOG_WRITE_TOKEN: value }, guard, transport);
  await assert.rejects(activateWith('b'.repeat(64)), /unconfirmed/);
  await assert.rejects(activateWith(token, () => { throw Error('stale approval'); }), /stale approval/);
  await assert.rejects(activateWith(token, undefined, async () => new Response('wrong')), /exact signed/);
  assert.equal(await (await send(url + catalogPath)).text(), before);
  await activateWith(token, undefined, (endpoint, options) => {
    assert.equal(endpoint, url + '/activate');
    assert.equal(options.redirect, 'error');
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
