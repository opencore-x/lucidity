import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import worker from '../infra/daemon-updates/catalog-worker.mjs';
import { catalogPath, sha256 } from '../infra/daemon-updates/activate-internal-catalog.mjs';
import { fixtureKeys } from '../infra/daemon-updates/catalog-rehearsal.mjs';
import { hostedCatalogRehearsal, rehearsalBucket, rehearsalEnvironment, rehearsalOrigin,
  rehearsalWorkflow } from '../infra/daemon-updates/hosted-catalog-rehearsal.mjs';

const { privateKey } = generateKeyPairSync('ed25519');
const keys = fixtureKeys(privateKey);
const commit = 'a'.repeat(40), account = 'b'.repeat(32), token = 'c'.repeat(64);
const owner = { login: 'fixture-owner', id: 123 };
const repo = 'opencore-x/lucidity';
const s3Host = `${account}.r2.cloudflarestorage.com`;
const env = {
  GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux', GITHUB_JOB: 'rehearse',
  GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/dev', GITHUB_REF_PROTECTED: 'true',
  GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '14', GITHUB_SHA: commit, GITHUB_WORKFLOW_SHA: commit,
  GITHUB_WORKFLOW_REF: `${repo}/${rehearsalWorkflow}@refs/heads/dev`, CATALOG_REHEARSAL_COMMIT: commit,
  CATALOG_REHEARSAL_ORIGIN: rehearsalOrigin, CATALOG_REHEARSAL_BUCKET: rehearsalBucket,
  CATALOG_REHEARSAL_OWNER: owner.login, CATALOG_REHEARSAL_R2_ACCOUNT_ID: account,
  CATALOG_REHEARSAL_R2_ACCESS_KEY_ID: 'fixture-id', CATALOG_REHEARSAL_R2_SECRET_ACCESS_KEY: 'fixture-secret',
  CATALOG_REHEARSAL_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  CATALOG_REHEARSAL_KEY_SHA256: sha256(keys.fixture), CATALOG_REHEARSAL_WRITE_TOKEN: token,
};

function fixture() {
  const objects = new Map(), calls = [], writes = [], activations = [];
  const state = { approved: true, dev: commit, protected: true, checkout: commit, environmentBranch: 'dev',
    workerRedirect: false, s3Redirect: false, differentBucket: false };
  const bucket = {
    async get(key) {
      const raw = objects.get(key);
      return raw === undefined ? null : { etag: sha256(raw), size: Buffer.byteLength(raw), arrayBuffer: async () => Buffer.from(raw) };
    },
    async put(key, raw, { onlyIf }) {
      if (onlyIf instanceof Headers && objects.has(key)) return null;
      if (onlyIf?.etagMatches && sha256(objects.get(key)) !== onlyIf.etagMatches) return null;
      objects.set(key, raw);
      return {};
    },
  };
  const deps = {
    checkout: () => state.checkout,
    get(path) {
      return {
        'branches/dev': { name: 'dev', protected: state.protected, commit: { sha: state.dev } },
        [`environments/${rehearsalEnvironment}`]: { id: 8, deployment_branch_policy: { custom_branch_policies: true },
          protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: owner }] }] },
        [`environments/${rehearsalEnvironment}/deployment-branch-policies`]: { total_count: 1,
          branch_policies: [{ name: state.environmentBranch, type: 'branch' }] },
        'actions/runs/14/approvals': [{ state: state.approved ? 'approved' : 'rejected', user: owner,
          environments: [{ id: 8, name: rehearsalEnvironment }] }],
      }[path];
    },
    async fetch(input, options) {
      const url = new URL(input);
      const method = options.method ?? 'GET';
      calls.push([method, url.href]);
      assert.equal(url.protocol, 'https:');
      assert.equal(options.redirect, 'manual');
      assert(options.signal instanceof AbortSignal);
      if (url.origin === rehearsalOrigin) {
        if (state.workerRedirect) return Response.redirect('https://elsewhere.invalid');
        if (url.pathname === '/activate') activations.push(JSON.parse(options.body));
        const response = await worker.fetch(new Request(url, options), {
          CATALOG: state.differentBucket ? { get: async () => null } : bucket,
          CATALOG_WRITE_TOKEN: token, CATALOG_PUBLIC_KEYS: JSON.stringify(keys),
        });
        if (response.ok && method === 'POST' && activations.length === 5) state.afterWrite?.();
        return response;
      }
      assert.equal(url.host, s3Host);
      assert.match(options.headers.authorization, /^AWS4-HMAC-SHA256 Credential=fixture-id\//);
      if (state.s3Redirect) return Response.redirect('https://elsewhere.invalid');
      if (url.pathname === `/${rehearsalBucket}`) {
        assert.equal(url.search, '?list-type=2&max-keys=1');
        assert.equal(method, 'GET');
        return new Response(`<ListBucketResult><Name>${rehearsalBucket}</Name><KeyCount>${objects.size}</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>`);
      }
      assert(url.pathname.startsWith(`/${rehearsalBucket}/`));
      const key = url.pathname.slice(rehearsalBucket.length + 2);
      if (method === 'PUT') {
        assert.equal(options.headers['if-none-match'], '*');
        writes.push(key);
        const created = await bucket.put(key, options.body, { onlyIf: new Headers({ 'If-None-Match': '*' }) });
        return new Response('', { status: created ? 200 : 412 });
      }
      assert.equal(method, 'GET');
      return new Response(objects.get(key), { status: objects.has(key) ? 200 : 404 });
    },
  };
  return { objects, calls, writes, activations, state, deps };
}

test('the manual live rehearsal has a dedicated approval boundary and the PR fixture has no secrets', () => {
  const workflow = readFileSync(new URL(`../${rehearsalWorkflow}`, import.meta.url), 'utf8');
  assert.match(workflow, /^on:\n  workflow_dispatch:\n/m);
  assert.doesNotMatch(workflow, /pull_request|id-token|contents: write/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/dev' && github\.ref_protected && github\.sha == inputs\.commit && github\.run_attempt == '1'/);
  assert.doesNotMatch(workflow, /refs\/heads\/main/);
  assert.match(workflow, /^    environment: desktop-catalog-rehearsal$/m);
  const pr = readFileSync(new URL('./workflows/desktop-catalog-rehearsal.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(pr, /secrets\.|environment:|hosted-catalog-rehearsal\.mjs/);
});

test('hosted rehearsal sends only to the pinned HTTPS services, creates only fixture objects and keeps backups private', async () => {
  const f = fixture();
  const proof = await hostedCatalogRehearsal(env, f.deps);
  assert.equal(f.activations.filter(request => sha256(request.raw) === proof.finalSha256).length, 1);
  assert.equal(f.objects.size, 4);
  assert.equal(sha256(f.objects.get('internal.json')), proof.finalSha256);
  assert.equal(sha256(f.objects.get(`backups/${proof.predecessorSha256}.json`)), proof.predecessorSha256);
  assert.equal(sha256(f.objects.get(`backups/${proof.winnerSha256}.json`)), proof.winnerSha256);
  assert.deepEqual(f.writes, ['internal.json', `backups/${proof.finalSha256}.json`]);
  assert.equal(f.calls.filter(([method]) => method === 'HEAD').length, 4);
  assert(!f.calls.some(([method]) => method === 'DELETE'));
});

test('invalid resources, untrusted dispatches and missing approvals stop before any endpoint call', async t => {
  for (const [label, overrides] of Object.entries({
    'production Worker': { CATALOG_REHEARSAL_ORIGIN: 'https://catalog.lucidity.build' },
    'wrong bucket': { CATALOG_REHEARSAL_BUCKET: 'lucidity-downloads' },
    'wrong endpoint syntax': { CATALOG_REHEARSAL_ORIGIN: `${rehearsalOrigin}/` },
    'malformed account': { CATALOG_REHEARSAL_R2_ACCOUNT_ID: 'other' },
    'wrong key': { CATALOG_REHEARSAL_KEY_SHA256: 'f'.repeat(64) },
    'missing token': { CATALOG_REHEARSAL_WRITE_TOKEN: '' },
    'PR execution': { GITHUB_EVENT_NAME: 'pull_request' },
    'main execution': { GITHUB_REF: 'refs/heads/main', GITHUB_WORKFLOW_REF: `${repo}/${rehearsalWorkflow}@refs/heads/main` },
    'unprotected dispatch ref': { GITHUB_REF_PROTECTED: 'false' },
    'untrusted ref': { GITHUB_REF: 'refs/heads/fixture' },
    'other workflow': { GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/other.yml@refs/heads/dev` },
    'different workflow checkout': { GITHUB_WORKFLOW_SHA: 'd'.repeat(40) },
    'self-hosted runner': { RUNNER_ENVIRONMENT: 'self-hosted' },
    're-run': { GITHUB_RUN_ATTEMPT: '2' },
    'no run ID': { GITHUB_RUN_ID: undefined },
    'no approval record': { GITHUB_RUN_ID: '15' },
  })) await t.test(label, async () => {
    const f = fixture();
    await assert.rejects(hostedCatalogRehearsal({ ...env, ...overrides }, f.deps));
    assert.deepEqual(f.calls, []);
  });
});

test('nonempty storage, redirects, a mismatched binding or a revoked approval fail closed', async t => {
  for (const [label, arrange, expected, writes] of [
    ['preexisting data', f => f.objects.set('unrelated', 'keep'), /empty private fixture bucket/, 0],
    ['R2 redirect', f => { f.state.s3Redirect = true; }, /must not redirect/, 0],
    ['Worker redirect', f => { f.state.workerRedirect = true; }, /must not redirect/, 0],
    ['wrong Worker binding', f => { f.state.differentBucket = true; }, /catalog unavailable/, 1],
    ['revoked approval', f => { f.state.approved = false; }, /must approve/, 0],
    ['changed dev', f => { f.state.dev = 'e'.repeat(40); }, /reviewed protected dev/, 0],
    ['changed checkout', f => { f.state.checkout = 'e'.repeat(40); }, /reviewed protected dev/, 0],
    ['removed dev protection', f => { f.state.protected = false; }, /reviewed protected dev/, 0],
    ['environment allows main', f => { f.state.environmentBranch = 'main'; }, /dev only/, 0],
  ]) await t.test(label, async () => {
    const f = fixture();
    arrange(f);
    await assert.rejects(hostedCatalogRehearsal(env, f.deps), expected);
    assert.equal(f.writes.length, writes);
    assert.deepEqual(f.activations, []);
    if (label === 'preexisting data') assert.deepEqual([...f.objects], [['unrelated', 'keep']]);
  });
});

test('approval revocation or dev advancement after the simulated lost response blocks completion', async t => {
  for (const [label, change, expected] of [
    ['revoked approval', state => { state.approved = false; }, /must approve/],
    ['dev advanced', state => { state.dev = 'e'.repeat(40); }, /reviewed protected dev/],
  ]) await t.test(label, async () => {
    const f = fixture();
    f.state.afterWrite = () => change(f.state);
    await assert.rejects(hostedCatalogRehearsal(env, f.deps), expected);
    assert.equal(f.activations.length, 5);
    assert.deepEqual(f.writes, ['internal.json']);
  });
});
