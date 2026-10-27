import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import {
  deleteClerkIdentity,
  type CleanupCheckpoint,
  type IdentityCleanup,
} from './deleteClerkIdentity.js';

const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
});
let requests: Array<{ url: string; init?: RequestInit }>;
let responses: Response[];
let saved: IdentityCleanup | undefined;
const checkpoint = (): CleanupCheckpoint => ({
  state: saved,
  save: async (state) => {
    saved = structuredClone(state);
  },
});
const json = (value: unknown) => Response.json(value);
const apple = () => json({ external_accounts: [{ provider: 'oauth_apple' }] });
beforeEach(() => {
  requests = [];
  responses = [];
  saved = undefined;
  Object.assign(process.env, {
    CLERK_SECRET_KEY: 'test-clerk',
    CLERK_LEGACY_SECRET_KEY: 'test-legacy',
    APPLE_CLIENT_ID: 'my.lucidity.web',
    APPLE_TEAM_ID: 'TEAM',
    APPLE_KEY_ID: 'KEY',
    APPLE_PRIVATE_KEY: privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString(),
    APPLE_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  });
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    const response = responses.shift();
    assert.ok(response, 'unexpected network request');
    return response;
  };
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env = { ...originalEnv };
});

test('revokes Apple before Clerk deletion, with a valid short-lived client secret', async () => {
  responses = [
    apple(),
    json([{ token: 'secret-apple-token' }]),
    new Response(),
    new Response(),
  ];
  const snapshots: string[] = [];
  await deleteClerkIdentity('user_one', false, {
    save: async (state) => {
      snapshots.push(JSON.stringify(state));
    },
  });
  assert.deepEqual(
    requests.map((r) => [r.url, r.init?.method ?? 'GET']),
    [
      ['https://api.clerk.com/v1/users/user_one', 'GET'],
      [
        'https://api.clerk.com/v1/users/user_one/oauth_access_tokens/oauth_apple',
        'GET',
      ],
      ['https://appleid.apple.com/auth/revoke', 'POST'],
      ['https://api.clerk.com/v1/users/user_one', 'DELETE'],
    ],
  );
  assert.ok(snapshots.every((s) => !s.includes('secret-apple-token')));
  const body = requests[2]!.init!.body as URLSearchParams;
  assert.equal(body.get('token'), 'secret-apple-token');
  assert.equal(body.get('token_type_hint'), 'access_token');
  const [header, payload, signature] = body.get('client_secret')!.split('.');
  assert.equal(
    verify(
      'sha256',
      Buffer.from(`${header}.${payload}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature!, 'base64url'),
    ),
    true,
  );
  const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString());
  assert.equal(claims.sub, 'my.lucidity.web');
  assert.equal(claims.iss, 'TEAM');
  assert.equal(claims.exp - claims.iat, 300);
  assert.deepEqual(JSON.parse(snapshots[1]!).tokens, []);
});

test('a failed or lost revoke retries the saved token without refreshing a revoked grant', async () => {
  responses = [
    apple(),
    json([{ token: 'retry-token' }]),
    new Response('', { status: 503 }),
  ];
  await assert.rejects(deleteClerkIdentity('user_one', false, checkpoint()));
  assert.equal(saved?.tokens.length, 1);
  assert.ok(!requests.some((r) => r.init?.method === 'DELETE'));
  requests = [];
  responses = [new Response(), new Response('', { status: 503 })];
  await assert.rejects(deleteClerkIdentity('user_one', false, checkpoint()));
  assert.equal(saved?.tokens.length, 0);
  requests = [];
  responses = [new Response('', { status: 404 })];
  await deleteClerkIdentity('user_one', false, checkpoint());
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.init!.method, 'DELETE');
});

test('does not revoke until the encrypted checkpoint is durable', async () => {
  responses = [apple(), json([{ token: 'token' }])];
  await assert.rejects(
    deleteClerkIdentity('user_one', false, {
      save: async () => {
        throw new Error('database unavailable');
      },
    }),
  );
  assert.equal(requests.length, 2);
});

test('ciphertext cannot be replayed for another identity or changed client ID', async () => {
  responses = [
    apple(),
    json([{ token: 'token' }]),
    new Response('', { status: 500 }),
  ];
  await assert.rejects(deleteClerkIdentity('user_one', false, checkpoint()));
  requests = [];
  await assert.rejects(deleteClerkIdentity('user_two', false, checkpoint()));
  assert.equal(requests.length, 0);
  process.env.APPLE_CLIENT_ID = 'another-client';
  await assert.rejects(deleteClerkIdentity('user_one', false, checkpoint()));
  assert.equal(requests.length, 0);
});

test('missing credentials or missing tokens never fall through to Clerk deletion', async () => {
  delete process.env.APPLE_PRIVATE_KEY;
  responses = [apple()];
  await assert.rejects(deleteClerkIdentity('user_one', false, checkpoint()));
  assert.equal(requests.length, 1);
  process.env.APPLE_PRIVATE_KEY = privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString();
  requests = [];
  responses = [apple(), json([])];
  await assert.rejects(deleteClerkIdentity('user_one', false, checkpoint()));
  assert.equal(requests.length, 2);
  assert.equal(saved, undefined);
});

test('non-Apple accounts need no Apple secrets, and deleted Clerk users are idempotent', async () => {
  delete process.env.APPLE_PRIVATE_KEY;
  responses = [
    json({ external_accounts: [{ provider: 'oauth_google' }] }),
    new Response(),
  ];
  await deleteClerkIdentity('user_one', false, checkpoint());
  assert.equal(requests.length, 2);
  responses = [new Response('', { status: 404 })];
  saved = undefined;
  await deleteClerkIdentity('user_one', false, checkpoint());
});

test('legacy Apple cleanup requires its own client configuration', async () => {
  responses = [apple()];
  await assert.rejects(deleteClerkIdentity('legacy_user', true, checkpoint()));
  assert.equal(
    (requests[0]!.init!.headers as Record<string, string>).Authorization,
    'Bearer test-legacy',
  );
  for (const suffix of ['CLIENT_ID', 'TEAM_ID', 'KEY_ID', 'PRIVATE_KEY'])
    process.env[`APPLE_LEGACY_${suffix}`] = process.env[`APPLE_${suffix}`];
  responses = [
    apple(),
    json([{ token: 'legacy-token' }]),
    new Response(),
    new Response(),
  ];
  await deleteClerkIdentity('legacy_user', true, checkpoint());
});
