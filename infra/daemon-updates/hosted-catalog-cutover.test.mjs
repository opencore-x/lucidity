import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { catalogOrigin, catalogPath, sha256 } from './activate-internal-catalog.mjs';
import { catalogCutover } from './hosted-catalog-cutover.mjs';

const candidate = 'a'.repeat(40);
const account = 'b'.repeat(32);
const now = Date.parse('2026-12-17T00:00:00Z');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const keys = JSON.stringify({ fixture: publicKey.export({ type: 'spki', format: 'pem' }) });
const r2 = `https://${account}.r2.cloudflarestorage.com/lucidity-desktop-catalog/internal.json`;
const origins = ['https://api.lucidity.build', 'https://api.lucidity.my'];
const backup = '/backups/';

function signed(fields = {}) {
  const payload = Buffer.from(JSON.stringify({
    schema: 2, channel: 'internal', distributionPaused: false, sequence: 12,
    issuedAt: new Date(now - 3600_000).toISOString(), expiresAt: new Date(now + 3600_000).toISOString(), ...fields,
  }));
  return JSON.stringify({ keyId: 'fixture', payload: payload.toString('base64'),
    signature: sign(null, payload, privateKey).toString('base64') }, null, 2) + '\n';
}

const raw = signed();
const predecessor = sha256(raw);
const serve = (body, marker) => new Response(body, { headers: {
  'Cache-Control': 'no-store', ...(marker ? { 'X-Lucidity-Catalog': marker } : {}),
} });

function fixture({ phase = 'seed', job = 'seed', env = {}, raw = signed(), respond, get } = {}) {
  const run = {
    CATALOG_CUTOVER_PHASE: phase, CATALOG_CUTOVER_PREVIOUS: sha256(raw),
    CATALOG_CUTOVER_KEYS_SHA256: sha256(keys), DESKTOP_CATALOG_PUBLIC_KEYS: keys,
    DESKTOP_RELEASE_OWNER: 'fixture-owner', RELEASE_COMMIT: candidate, GITHUB_JOB: job,
    GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
    GITHUB_REPOSITORY: 'opencore-x/lucidity', GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/heads/main', GITHUB_REF_PROTECTED: 'true', GITHUB_SHA: candidate, GITHUB_RUN_ATTEMPT: '1',
    GITHUB_WORKFLOW_SHA: candidate, GITHUB_RUN_ID: '30',
    GITHUB_WORKFLOW_REF: 'opencore-x/lucidity/.github/workflows/desktop-catalog-cutover.yml@refs/heads/main',
    DESKTOP_CATALOG_SEED_ACCOUNT_ID: account, DESKTOP_CATALOG_SEED_ACCESS_KEY_ID: 'fixture-access',
    DESKTOP_CATALOG_SEED_SECRET_ACCESS_KEY: 'fixture-secret', ...env,
  };
  const calls = [];
  const approval = { environments: [{ id: 20, name: 'desktop-catalog' }], state: 'approved',
    user: { login: 'fixture-owner', id: 10 } };
  const metadata = {
    'branches/main': { name: 'main', protected: true, commit: { sha: candidate } },
    'environments/desktop-catalog': { id: 20, deployment_branch_policy: { custom_branch_policies: true },
      protection_rules: [{ type: 'required_reviewers',
        reviewers: [{ type: 'User', reviewer: approval.user }] }] },
    'environments/desktop-catalog/deployment-branch-policies': {
      total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }],
    },
    'actions/runs/30/approvals': [approval],
  };
  let stored;
  const fetch = async (input, options) => {
    const url = new URL(input);
    const method = options.method ?? 'GET';
    calls.push({ url: url.href, method, options });
    assert.equal(options.redirect, 'error');
    const custom = await respond?.(url, method, calls);
    if (custom) return custom;
    if (url.href === r2) {
      if (method === 'HEAD') return new Response(null, { status: stored ? 200 : 404 });
      if (method === 'PUT') {
        stored = options.body;
        return new Response(null);
      }
      assert.equal(method, 'GET');
      return new Response(stored);
    }
    if (url.pathname.includes(backup)) return new Response(null, { status: 404 });
    assert.equal(url.pathname, catalogPath);
    assert([...origins, catalogOrigin].includes(url.origin));
    return serve(raw, phase === 'after-switch' || url.origin === catalogOrigin ? 'r2-v1' : undefined);
  };
  return {
    calls,
    execute: () => catalogCutover(run, {
      get(path) {
        assert.ok(Object.hasOwn(metadata, path), path);
        return get ? get(path, metadata[path], calls) : metadata[path];
      },
      source: () => ({ commit: candidate }), now: () => now, fetch,
    }),
  };
}

test('legacy preflight reports the authenticated digest without touching R2 or requiring approval', async () => {
  const { execute, calls } = fixture({ phase: 'preflight', job: 'inspect', env: {
    CATALOG_CUTOVER_PREVIOUS: '', DESKTOP_CATALOG_SEED_SECRET_ACCESS_KEY: undefined,
  }, get(path, value) {
    assert.equal(path, 'branches/main');
    return value;
  } });
  assert.deepEqual(await execute(), {
    phase: 'preflight', commit: candidate, sha256: predecessor, sequence: 12,
    expiresAt: new Date(now + 3600_000).toISOString(), seeded: false,
  });
  assert.deepEqual(calls.map(x => x.url), origins.map(origin => origin + catalogPath));
});

test('seed inspection is read-only and requires a pinned predecessor', async () => {
  const inspect = fixture({ job: 'inspect' });
  assert.equal((await inspect.execute()).seeded, false);
  assert.equal(inspect.calls.length, 2);
  await assert.rejects(fixture({ job: 'inspect', env: { CATALOG_CUTOVER_PREVIOUS: '' } }).execute(), /reviewed predecessor/);
});

test('approved seed sends one signed conditional PUT and reads back the exact bytes', async () => {
  let approvals = 0;
  const { execute, calls } = fixture({ get(path, value) {
    if (path.endsWith('/approvals')) approvals++;
    return value;
  } });
  assert.equal((await execute()).seeded, true);
  const privateCalls = calls.filter(x => x.url === r2);
  assert.deepEqual(privateCalls.map(x => x.method), ['HEAD', 'PUT', 'GET']);
  const put = privateCalls[1].options;
  assert(put.body.equals(Buffer.from(raw)));
  assert.equal(put.headers['if-none-match'], '*');
  assert.match(put.headers.authorization, /SignedHeaders=[^,]*if-none-match/);
  assert.equal(calls.filter(x => origins.some(origin => x.url.startsWith(origin))).length, 4);
  assert.equal(approvals, 3);
});

test('seed refuses a wrong invocation, target or missing settings', async () => {
  for (const env of [
    { GITHUB_REF: 'refs/heads/dev' }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_REF_PROTECTED: 'false' }, { GITHUB_WORKFLOW_SHA: 'f'.repeat(40) }, { RUNNER_ENVIRONMENT: 'self-hosted' },
    { GITHUB_REPOSITORY: 'another/lucidity' }, { GITHUB_RUN_ID: undefined },
    { DESKTOP_CATALOG_SEED_ACCOUNT_ID: 'other.example/' }, { DESKTOP_CATALOG_SEED_SECRET_ACCESS_KEY: '' },
    { CATALOG_CUTOVER_PHASE: 'after-switch' }, { CATALOG_CUTOVER_KEYS_SHA256: 'f'.repeat(64) },
  ]) {
    const { execute, calls } = fixture({ env });
    await assert.rejects(execute());
    assert(calls.every(x => origins.includes(new URL(x.url).origin)));
  }
});

test('unsigned, expired, paused, invalid-sequence and changed catalogs cannot seed', async () => {
  for (const input of [
    raw.replace(/"signature": "./, '"signature": "'), signed({ sequence: 0 }),
    signed({ expiresAt: new Date(now - 1).toISOString() }), signed({ distributionPaused: true }),
  ]) {
    const { execute, calls } = fixture({ raw: input });
    await assert.rejects(execute());
    assert(!calls.some(x => x.url === r2));
  }
  const changed = fixture({ respond(url, method, calls) {
    return url.origin === origins[1] && calls.some(x => x.url === r2) ? serve(signed({ sequence: 13 })) : undefined;
  } });
  await assert.rejects(changed.execute(), /routes disagree/);
  assert(!changed.calls.some(x => x.method === 'PUT'));
  await assert.rejects(fixture({ env: { CATALOG_CUTOVER_PREVIOUS: 'f'.repeat(64) } }).execute(), /reviewed predecessor/);
});

test('main or approval changing after the read-only checks prevents the write', async () => {
  const unapproved = fixture({ get(path, value) { return path.endsWith('/approvals') ? [] : value; } });
  await assert.rejects(unapproved.execute(), /release owner must approve/);
  assert.equal(unapproved.calls.length, 0);
  for (const state of ['main', 'approval']) {
    const { execute, calls } = fixture({ get(path, value, calls) {
      if (!calls.some(x => x.url === r2)) return value;
      if (state === 'main' && path === 'branches/main') return { ...value, commit: { sha: 'f'.repeat(40) } };
      if (state === 'approval' && path.endsWith('/approvals')) return [];
      return value;
    } });
    await assert.rejects(execute(), /main commit|release owner must approve/);
    assert(!calls.some(x => x.method === 'PUT'));
  }
});

test('existing object or inaccessible bucket blocks the seed before PUT', async () => {
  for (const status of [200, 403, 500]) {
    const { execute, calls } = fixture({ respond(url, method) {
      if (url.href === r2 && method === 'HEAD') return new Response(null, { status });
    } });
    await assert.rejects(execute(), /object must be absent/);
    assert.deepEqual(calls.filter(x => x.url === r2).map(x => x.method), ['HEAD']);
  }
});

test('conflicts, timeouts and mismatched private readback never replay a seed', async () => {
  for (const failure of [409, 412, 500, 'timeout', 'readback']) {
    const { execute, calls } = fixture({ respond(url, method) {
      if (url.href !== r2) return;
      if (method === 'GET' && failure === 'readback') return new Response(raw.trim());
      if (method !== 'PUT') return;
      if (failure === 'timeout') throw new DOMException('fixture timeout', 'TimeoutError');
      if (typeof failure === 'number') return new Response(null, { status: failure });
    } });
    await assert.rejects(execute(), /Never replay the PUT/);
    assert.equal(calls.filter(x => x.method === 'PUT').length, 1);
  }
});

test('before and after the Caddy switch require the respective markers, matching bytes and private backups', async () => {
  for (const phase of ['before-switch', 'after-switch']) {
    const args = { phase, job: 'inspect' };
    const good = fixture(args);
    assert.equal((await good.execute()).sha256, predecessor);
    assert.equal(good.calls.filter(x => new URL(x.url).pathname.endsWith(catalogPath)).length, 3);
    assert.equal(good.calls.filter(x => new URL(x.url).pathname.includes(backup)).length, 6);
    assert(good.calls.every(x => x.url !== r2 && ['GET', 'HEAD'].includes(x.method)));
    for (const response of [
      url => url.origin === catalogOrigin && serve(raw),
      url => url.origin === origins[0] && serve(raw, phase === 'after-switch' ? undefined : 'r2-v1'),
      url => url.origin === catalogOrigin && serve(raw.trim(), 'r2-v1'),
      url => url.origin === catalogOrigin && new Response(raw, { status: 302 }),
      url => url.origin === catalogOrigin && new Response(raw, { headers: { 'X-Lucidity-Catalog': 'r2-v1' } }),
      url => url.pathname.includes(backup) && new Response(raw),
    ]) {
      const bad = fixture({ ...args, respond(url) { return response(url) || undefined; } });
      await assert.rejects(bad.execute());
    }
  }
});

test('only the protected main seed job receives the temporary object credentials', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/desktop-catalog-cutover.yml', import.meta.url), 'utf8');
  const [inspect, seed] = workflow.split('\n  seed:\n');
  assert.match(inspect, /workflow_dispatch:/);
  assert.doesNotMatch(inspect, /environment:|secrets\./);
  for (const jobs of [inspect, seed]) {
    assert.match(jobs, /github.ref == 'refs\/heads\/main' && github.ref_protected && github.sha == inputs.commit/);
    assert.match(jobs, /runs-on: ubuntu-latest/);
  }
  assert.match(seed, /needs: inspect/);
  assert.match(seed, /inputs.phase == 'seed'/);
  assert.match(seed, /environment: desktop-catalog/);
  assert.match(seed, /group: desktop-hosted-distribution/);
  assert.deepEqual([...seed.matchAll(/secrets\.(\w+)/g)].map(match => match[1]), [
    'DESKTOP_CATALOG_SEED_ACCESS_KEY_ID', 'DESKTOP_CATALOG_SEED_SECRET_ACCESS_KEY',
  ]);
});
