import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { approval } from '../apps/desktop/scripts/native-package-plan.mjs';
import { activate, sha256 } from '../infra/daemon-updates/activate-internal-catalog.mjs';
import { runTitle } from '../scripts/daemon-archives/verify.mjs';
import { distributionWorkflow, extendCatalog, locateInputs, readCatalogs, readPlan, requireDistributionRun,
  requireOwnerApproval, verifyPublicEvidence, verifyWindowsEvidence, waitForCatalogOrigin } from '../scripts/desktop-release/hosted-distribution.mjs';
import { repository } from '../scripts/prerelease/verify.mjs';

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
const plan = {
  signingRun: 401, windowsRun: 402, prereleaseRun: 400, archiveVerificationRun: 403,
  keysSha256: hash, previousSha256: hash, compatibility, macNotes: 'Mac release', windowsNotes: 'Unsigned Windows tester',
  nativeAcceptance: { macDigest: digest, windowsDigest: digest, evidence: 'https://github.com/opencore-x/lucidity/actions/runs/404' },
};

test('the workflow keeps credentials and write access behind separate main-only approvals', async () => {
  const yaml = await readFile(new URL('workflows/desktop-hosted-distribution.yml', import.meta.url), 'utf8');
  assert.match(yaml, /^on:\n  workflow_dispatch:/m);
  assert.match(yaml, /^    if: .*github\.ref == 'refs\/heads\/main' && github\.sha == inputs\.commit$/m);
  const [preflight, catalog, publish] = yaml.split('\njobs:\n')[1].split(/\n(?=  [a-z]+:\n)/);
  assert.doesNotMatch(preflight, /environment:|secrets\.|contents: write/);
  assert.match(catalog, /needs: preflight\n    environment: desktop-catalog/);
  assert.match(catalog, /secrets\.DESKTOP_CATALOG_SIGNING_KEY/);
  assert.doesNotMatch(catalog, /contents: write/);
  assert.match(publish, /needs: \[preflight, catalog\]\n    environment: desktop-publication/);
  assert.match(publish, /contents: write/);
  assert.doesNotMatch(publish, /secrets\./);
  for (const job of [preflight, catalog, publish]) {
    assert.match(job, /runs-on: ubuntu-latest/);
    assert.match(job, /uses: actions\/checkout@[^\n]+\n        with:\n          ref: \$\{\{ github.sha \}\}\n          fetch-depth: 2\n/);
  }
});

test('a depth-two checkout retains both parents for the exact promoted PR receipt', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'desktop-promoted-receipt-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const origin = join(folder, 'origin');
  await mkdir(origin);
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test',
    '-c', 'commit.gpgsign=false', ...args], { cwd, input: '', encoding: 'utf8' }).trim();
  git(origin, 'init', '-q', '-b', 'main');
  const tree = git(origin, 'mktree');
  const common = git(origin, 'commit-tree', tree, '-m', 'Common ancestor');
  const base = git(origin, 'commit-tree', tree, '-p', common, '-m', 'Release base');
  const head = git(origin, 'commit-tree', tree, '-p', common, '-m', 'Release head');
  const promoted = git(origin, 'commit-tree', tree, '-p', base, '-p', head, '-m', 'Promoted release');
  git(origin, 'update-ref', 'refs/heads/main', promoted);
  const receipt = { pr: 10, runId: 42, tree, base, head, approved: true, scope: { desktop: true } };
  const pinned = (depth) => {
    const directory = join(folder, `depth-${depth}`);
    git(folder, 'clone', '-q', '--depth', String(depth), pathToFileURL(origin).href, directory);
    return { commit: git(directory, 'rev-parse', 'HEAD'), tree: git(directory, 'rev-parse', 'HEAD^{tree}'),
      parents: git(directory, 'show', '-s', '--format=%P').split(' ') };
  };
  assert.throws(() => approval(pinned(1), () => receipt), /exact main candidate/);
  const source = pinned(2);
  assert.equal(source.commit, promoted);
  assert.deepEqual(source.parents, [base, head]);
  assert.equal(approval(source, () => receipt), 42);
  assert.throws(() => approval(source, () => ({ ...receipt, head: common })), /exact main candidate/);
});

test('release input pins reviewed bytes and exact main workflow identity', () => {
  assert.deepEqual(readPlan(JSON.stringify(plan)), plan);
  assert.throws(() => readPlan(JSON.stringify({ ...plan, nativeAcceptance: { ...plan.nativeAcceptance, macDigest: '' } })));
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

test('installer handoffs require exact completed attempts and the reviewed ZIPs', () => {
  const signing = workflowRun(401, '.github/workflows/desktop-hosted-signing.yml');
  const windows = workflowRun(402, '.github/workflows/desktop-windows-tester.yml');
  const artifact = (id, name, run) => ({ id, name: `${name}-${run.id}-2`, expired: false, digest, size_in_bytes: 1048,
    workflow_run: { id: run.id, head_branch: 'main', head_sha: source.commit, repository_id: repo.id, head_repository_id: repo.id } });
  const mac = artifact(111, 'desktop-signed-installers', signing);
  const runtime = artifact(112, 'desktop-runtime-release', signing);
  const app = artifact(113, 'desktop-windows-tester-assets', windows);
  const evidence = artifact(114, 'desktop-windows-tester-evidence', windows);
  const routes = {
    'actions/runs/401': signing, 'actions/runs/402': windows,
    'actions/runs/401/artifacts?per_page=100': { artifacts: [mac, runtime] },
    'actions/runs/402/artifacts?per_page=100': { artifacts: [app, evidence] },
  };
  const get = path => routes[path];
  const artifacts = locateInputs(get, source, plan);
  const receipt = { daemonSetupSha256: hash };
  const smoke = { platform: 'win32', arch: 'x64', signInGate: true, connection: { auth: 'signed-out' } };
  const staging = { source, signingRun: artifacts.run, prereleaseRunId: 400, catalogTrustSha256: hash,
    runtimeReleaseArtifact: artifacts.runtime, manifestSha256: hash, installedSignedOut: true };
  verifyWindowsEvidence(staging, receipt, smoke, source, plan, artifacts);
  assert.throws(() => verifyWindowsEvidence({ ...staging, runtimeReleaseArtifact: artifacts.mac }, receipt, smoke, source, plan, artifacts), /different runtime/);
  assert.throws(() => verifyWindowsEvidence(staging, receipt, { ...smoke, signInGate: false }, source, plan, artifacts), /native Windows/);
  app.digest = 'sha256:' + 'b'.repeat(64);
  assert.throws(() => locateInputs(get, source, plan), /reviewed native acceptance/);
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

test('origin verifies signatures, uses compare-and-swap, and refuses retirement or pause changes', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'catalog-fixture-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'internal.json'), backups = join(folder, 'backups');
  await mkdir(backups);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keys = { fixture: publicKey.export({ type: 'spki', format: 'pem' }) };
  const make = catalog => {
    const payload = Buffer.from(JSON.stringify(catalog));
    return JSON.stringify({ keyId: 'fixture', payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64') });
  };
  const before = make(prior);
  const next = extendCatalog(prior, release, compatibility, clients, now);
  const raw = make(next), expected = sha256(before);
  const request = { path, backups, keys, expected, raw, now };
  await writeFile(path, before);
  await assert.rejects(activate({ ...request, raw: make({ ...next, clients: [] }) }), /retire/);
  await assert.rejects(activate({ ...request, raw: make({ ...next, withdrawnVersions: [] }) }), /policy/);
  await assert.rejects(activate({ ...request, raw: JSON.stringify({ ...JSON.parse(raw), signature: '' }) }), /signature/);
  await assert.rejects(activate({ ...request, expected: hash }), /changed since preflight/);
  assert.equal(await readFile(path, 'utf8'), before);
  assert.equal(await activate(request), sha256(raw));
  assert.equal(await activate(request), sha256(raw));
  assert.equal(await readFile(path, 'utf8'), raw);
  assert.equal(await readFile(join(backups, expected + '.json'), 'utf8'), before);
});

test('both public API hosts must serve identical direct bounded bytes', async () => {
  const same = async () => new Response('catalog');
  assert.equal(await readCatalogs(same), 'catalog');
  await assert.rejects(readCatalogs(async url => new Response(url)), /disagree/);
  await assert.rejects(readCatalogs(async () => new Response('x', { status: 302 })), /unavailable/);
  await assert.rejects(readCatalogs(async () => new Response('x'.repeat(129 * 1024))), /size limit/);
});

test('the catalog job names only its runner IPv4 and waits for narrow origin access', async () => {
  const logs = [], delays = [], hosts = [];
  const deps = {
    get: async url => {
      assert.equal(url, 'https://api.ipify.org');
      return new Response('192.0.2.31\n');
    },
    probe: async host => hosts.push(host) === 2,
    wait: async ms => { delays.push(ms); },
    log: message => { logs.push(message); },
  };
  await waitForCatalogOrigin('lucidity-catalog@origin.example', deps);
  assert.deepEqual(hosts, ['origin.example', 'origin.example']);
  assert.deepEqual(delays, [8000]);
  assert.match(logs[0], /192\.0\.2\.31\/32 on TCP 22/);
  const offline = { ...deps, probe: async () => false };
  await assert.rejects(waitForCatalogOrigin('lucidity-catalog@origin.example', offline), /temporary runner firewall rule/);
  assert.equal(delays.length, 30);
  await assert.rejects(waitForCatalogOrigin('lucidity-catalog@origin.example', {
    ...deps, get: async () => new Response('2001:db8::1'), probe: assert.fail,
  }), /Expected the runner IPv4 address/);
});
