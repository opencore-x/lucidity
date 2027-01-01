import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { archiveUrl } from '../daemon-archives/plan.mjs';
import { runTitle } from '../daemon-archives/verify.mjs';
import { repository } from '../prerelease/verify.mjs';
import { activateBaselineCatalog, assertBaselineCatalogDelta, baselineCatalogProof, baselineCatalogWorkflow, extendBaselineCatalog,
  preflightBaselineCatalog, readBaselineCatalogPlan } from './windows-baseline-catalog.mjs';
import { baselineReleaseId, target } from './windows-baseline-receipt.mjs';
import { windowsBaseline } from './windows-baseline-source.mjs';

const commit = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const source = { commit, tree, version: '0.8.0', daemon: '0.20.1' };
const integrity = `sha512-${Buffer.alloc(64).toString('base64')}`;
const release = { version: '0.19.1', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.19.1.tgz',
  bytes: 8, integrity, platforms: [target], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1,
  runtimeArchives: { [target]: { archiveUrl: archiveUrl('0.19.1', target), bytes: 9, integrity } } };
const seal = { manifestSha256: 'c'.repeat(64), archiveSha256: 'd'.repeat(64) };
const build = { baseline: windowsBaseline, releaseId: baselineReleaseId(seal), seal, release };
const { runtimeArchives: _archives, ...oldArtifact } = release;
const previous = {
  schema: 2, channel: 'internal', sequence: 12, issuedAt: '2026-12-31T00:00:00.000Z', expiresAt: '2027-01-15T00:00:00.000Z',
  minimumVersion: '0.19.0', withdrawnVersions: [], distributionPaused: false, serverProtocols: [1],
  rollout: { percent: 10, salt: 'kept' },
  clients: [{ id: 'historical-tester', generation: 5, platform: 'windows', appVersion: '0.7.0', protocols: [1],
    minimumDaemon: '0.19.0', recommendedDaemon: '0.19.0', supported: true }],
  daemons: [{ artifact: { ...oldArtifact, version: '0.19.0', platforms: [target, 'darwin-x64'] },
    clientProtocols: [1], serverProtocols: [1], features: [] }],
};

test('appends only the pinned Windows Tester and the same-protocol daemon from the published baseline', () => {
  const next = extendBaselineCatalog(previous, build, Date.parse('2027-01-02'));
  assert.equal(next.sequence, 13);
  assert.deepEqual(next.daemons[1], { ...previous.daemons[0], artifact: release });
  assert.deepEqual(next.clients[1], { ...previous.clients[0], id: build.releaseId, appVersion: '0.7.1',
    generation: 6, minimumDaemon: '0.19.1', recommendedDaemon: '0.19.1' });
  assert.deepEqual(next.rollout, previous.rollout);
  assert.throws(() => extendBaselineCatalog(next, build), /already exists/);
  assert.throws(() => extendBaselineCatalog(previous, { ...build, releaseId: 'windows-0.8.0' }), /Unexpected Tester release identity/);
  assert.throws(() => extendBaselineCatalog(previous, { ...build, release: { ...release, platforms: ['darwin-arm64', target] } }),
    /Windows-only/);
});

test('delta validation rejects changes to policy, old recommendations, or appended identities', () => {
  const next = extendBaselineCatalog(previous, build);
  const policy = structuredClone(next);
  policy.rollout.percent = 100;
  assert.throws(() => assertBaselineCatalogDelta(previous, policy, build), /change catalog policy/);
  const recommendation = structuredClone(next);
  recommendation.clients[0].recommendedDaemon = '0.19.1';
  assert.throws(() => assertBaselineCatalogDelta(previous, recommendation, build), /rewrite or retire a client/);
  const substitution = structuredClone(next);
  substitution.clients[1].recommendedDaemon = '0.20.1';
  assert.throws(() => assertBaselineCatalogDelta(previous, substitution, build), /Unexpected appended baseline Tester client/);
  const extra = { ...next, clients: [...next.clients, { ...next.clients[1], id: 'windows-0.8.0' }] };
  assert.throws(() => assertBaselineCatalogDelta(previous, extra, build), /exactly one baseline Tester/);
});

function fixture({ approved = true, liveChanged = false, replaced = false, publicAttempt = 1, publicTitle = runTitle(release.version, release.runtimeArchives) } = {}) {
  const raw = 'fixture-predecessor';
  const signed = 'fixture-signed-baseline\n';
  const { publicKey } = generateKeyPairSync('ed25519');
  const publicKeys = JSON.stringify({ test: publicKey.export({ type: 'spki', format: 'pem' }) });
  const keysSha256 = sha256(publicKeys);
  const plan = { prereleaseRun: 99, baselineRun: 21, baselineArtifact: 45, baselineEvidence: 46,
    archiveVerificationRun: 72, keysSha256, previousSha256: sha256(raw) };
  const env = {
    GITHUB_JOB: 'catalog', GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
    GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: commit, RELEASE_COMMIT: commit, GITHUB_WORKFLOW_SHA: commit,
    GITHUB_WORKFLOW_REF: `${repository}/${baselineCatalogWorkflow}@refs/heads/main`,
    GITHUB_RUN_ID: '91', GITHUB_RUN_ATTEMPT: '1', BASELINE_CATALOG_PLAN: JSON.stringify(plan),
    DESKTOP_RELEASE_OWNER: 'fixture-owner', DESKTOP_CATALOG_PUBLIC_KEYS: publicKeys, RUNNER_TEMP: tmpdir(),
    DESKTOP_CATALOG_KEY_ID: 'test', DESKTOP_CATALOG_SIGNING_KEY: 'unused fixture',
    CHECKED_BASELINE: baselineCatalogProof(source, plan, build, previous.sequence + 1),
  };
  const owner = { login: env.DESKTOP_RELEASE_OWNER, id: 44 };
  const repo = { id: 100, full_name: repository };
  const paths = { '0.19.1': '/source.tgz', '0.19.1:win32-x64': '/windows.tgz' };
  const calls = { staged: 0, signed: 0, activated: 0 };
  let next;
  let reads = 0;
  const services = {
    readCheckout: () => source,
    checkMain: value => assert.deepEqual(value, source),
    checkApproval: (value, run) => assert.deepEqual([value, run], [source, plan.prereleaseRun]),
    get(endpoint) {
      if (endpoint === 'environments/desktop-catalog') return { id: 14, deployment_branch_policy: { custom_branch_policies: true },
        protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: owner }] }] };
      if (endpoint === 'environments/desktop-catalog/deployment-branch-policies')
        return { total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] };
      if (endpoint === 'actions/runs/91/approvals') return approved
        ? [{ state: 'approved', user: owner, environments: [{ id: 14, name: 'desktop-catalog' }] }] : [];
      if (endpoint === 'actions/runs/72') return { id: 72, path: '.github/workflows/verify-daemon-archives.yml', head_branch: 'dev',
        head_sha: 'f'.repeat(40), event: 'workflow_dispatch', repository: repo, head_repository: repo,
        status: 'completed', conclusion: 'success', display_title: publicTitle, run_attempt: publicAttempt };
      if (endpoint.startsWith('contents/')) return { sha: 'e'.repeat(40) };
      assert.equal(endpoint, 'actions/runs/72/attempts/1/jobs');
      return { jobs: [{ name: 'SHA-512 of the public files', conclusion: 'success', run_attempt: 1, labels: ['ubuntu-latest'] }] };
    },
    async readLive() {
      reads++;
      return calls.activated ? signed : ((reads === 2 && liveChanged) ? 'changed predecessor' : raw);
    },
    async stageBaseline(input) {
      calls.staged++;
      assert.deepEqual({ ...input, directory: '' }, { main: commit, prereleaseRunId: 99, baselineRunId: 21, artifactId: 45,
        evidenceArtifactId: 46, directory: '' });
      return { build: { ...build, catalogKeysSha256: keysSha256 }, release: replaced ? { ...release, bytes: 24 } : release, paths };
    },
    parseCatalog: value => value,
    catalogDaemonSupported: (_, version) => version === '0.19.1',
    verifyManifest: value => ({ manifest: value === signed ? next : previous }),
    async signCatalog(candidate, { artifacts, previous: signedPrevious }) {
      calls.signed++;
      assert.deepEqual(artifacts, paths);
      assert.equal(signedPrevious, raw);
      next = candidate;
      return signed.trimEnd();
    },
    async activate(expected, envelope, _env, recheck) {
      recheck();
      assert.equal(expected, plan.previousSha256);
      assert.equal(envelope, signed);
      calls.activated++;
    },
  };
  return { calls, env, services, plan };
}

test('binds the official stage, public verifier and live predecessor before the owner-approved activation', async () => {
  const { env, services, calls } = fixture();
  const result = await activateBaselineCatalog(env, services);
  assert.deepEqual(calls, { staged: 1, signed: 1, activated: 1 });
  assert.equal(result.sequence, 13);
  assert.equal(result.releaseId, build.releaseId);
});

test('preflight verifies the plan before owner approval without signing or activation', async () => {
  const { env, services, calls } = fixture({ approved: false });
  const result = await preflightBaselineCatalog({ ...env, GITHUB_JOB: 'preflight', DESKTOP_CATALOG_SIGNING_KEY: undefined }, services);
  assert.equal(result.proof, env.CHECKED_BASELINE);
  assert.equal(result.archiveVerificationRun, 72);
  assert.equal(result.releaseId, build.releaseId);
  assert.deepEqual(calls, { staged: 1, signed: 0, activated: 0 });
});

test('approved activation rejects a different preflight proof', async () => {
  const { env, services, calls } = fixture();
  await assert.rejects(activateBaselineCatalog({ ...env, CHECKED_BASELINE: '0'.repeat(64) }, services), /differs from the uncredentialed preflight/);
  assert.deepEqual(calls, { staged: 1, signed: 0, activated: 0 });
});

test('refuses a PR, absent owner approval and the wrong reviewed predecessor before staging', async () => {
  const { env, services, calls } = fixture({ approved: false });
  await assert.rejects(activateBaselineCatalog({ ...env, GITHUB_EVENT_NAME: 'pull_request' }, services), /fresh Desktop/);
  await assert.rejects(activateBaselineCatalog(env, services), /owner must approve/);
  assert.deepEqual(calls, { staged: 0, signed: 0, activated: 0 });
  const stale = fixture();
  stale.plan.previousSha256 = '0'.repeat(64);
  await assert.rejects(activateBaselineCatalog({ ...stale.env, BASELINE_CATALOG_PLAN: JSON.stringify(stale.plan) },
    stale.services), /reviewed digest/);
  assert.deepEqual(stale.calls, { staged: 0, signed: 0, activated: 0 });
  assert.throws(() => readBaselineCatalogPlan(JSON.stringify({ ...stale.plan, compatibility: {} })), /Unexpected baseline/);
});

test('refuses a changed predecessor, substituted declaration or wrong public verification before signing', async () => {
  for (const [options, error] of [
    [{ liveChanged: true }, /changed during baseline validation/],
    [{ replaced: true }, /differs from the installed baseline/],
    [{ publicAttempt: 2 }, /original public SHA-512/],
    [{ publicTitle: 'Verify daemon archives 0.20.1 wrong-digest' }, /exact runtime matrix/],
  ]) {
    const { env, services, calls } = fixture(options);
    await assert.rejects(activateBaselineCatalog(env, services), error);
    assert.deepEqual(calls, { staged: 1, signed: 0, activated: 0 });
  }
});

test('the predecessor workflow uses only the shared protected catalog environment', () => {
  const workflow = readFileSync(new URL(`../../${baselineCatalogWorkflow}`, import.meta.url), 'utf8');
  assert.match(workflow, /^on:\n  workflow_dispatch:/m);
  assert.match(workflow, /^    environment: desktop-catalog$/m);
  assert.match(workflow, /^    needs: preflight$/m);
  assert.match(workflow, /^  group: desktop-hosted-distribution$/m);
  assert.match(workflow, /github\.sha == inputs\.commit && github\.run_attempt == '1'/);
  assert.match(workflow, /secrets\.DESKTOP_CATALOG_WRITE_TOKEN/);
  assert.doesNotMatch(workflow, /CATALOG_SSH|KNOWN_HOSTS|contents: write|actions: write|hosted-distribution\.mjs (?:activate|publish)|R2_SECRET|desktop-publication/);
});
