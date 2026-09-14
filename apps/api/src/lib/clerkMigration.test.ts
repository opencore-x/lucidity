import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Hono } from 'hono';
import { getAuth } from '@hono/clerk-auth';
import { clerkMigrationMiddleware, usesLegacyClerk } from './clerkMigration.js';

const legacyHost = 'old-instance.clerk.accounts.dev';
const environment = {
  CLERK_PUBLISHABLE_KEY:
    'pk_live_' + Buffer.from('clerk.example.com$').toString('base64'),
  CLERK_LEGACY_PUBLISHABLE_KEY:
    'pk_test_' + Buffer.from(legacyHost + '$').toString('base64'),
  CLERK_LEGACY_SECRET_KEY: 'sk_test_fixture',
  CLERK_LEGACY_AUTH_UNTIL: '2026-10-01T00:00:00Z',
};
const now = Date.parse('2026-09-14T00:00:00Z');
// Unsigned fixtures exercise verifier selection, never authentication acceptance.
const bearer = (payload: unknown) =>
  `Bearer header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

test('cached signing keys cannot keep legacy sessions valid after the cutover deadline', async () => {
  const production = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const legacy = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = (
    key: typeof production,
    kid: string,
    iss: string,
    sub: string,
  ) => {
    const seconds = Math.floor(Date.now() / 1000);
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT', kid })}.${encode({
      iss,
      sub,
      sid: 'sess_cutover_fixture',
      iat: seconds,
      nbf: seconds - 1,
      exp: seconds + 300,
      v: 2,
      sts: 'active',
      azp: 'https://app.example.com',
    })}`;
    return `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), key.privateKey).toString('base64url')}`;
  };
  const settings = {
    ...environment,
    NODE_ENV: 'test',
    CLERK_SECRET_KEY: 'sk_live_fixture',
    CLERK_LEGACY_AUTH_UNTIL: new Date(Date.now() + 60_000).toISOString(),
  };
  const saved = Object.fromEntries(
    Object.keys(settings).map((key) => [key, process.env[key]]),
  );
  const originalFetch = globalThis.fetch;
  let keyFetches = 0;
  const fetchCalls: { url: string; authorization: string | null }[] = [];
  try {
    Object.assign(process.env, settings);
    globalThis.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const secret = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      ).get('Authorization');
      fetchCalls.push({ url, authorization: secret });
      assert.equal(
        new URL(url).pathname,
        '/v1/jwks',
        'only local JWKS fixtures may be requested',
      );
      const isLegacy = secret === `Bearer ${settings.CLERK_LEGACY_SECRET_KEY}`;
      assert.ok(isLegacy || secret === `Bearer ${settings.CLERK_SECRET_KEY}`);
      keyFetches++;
      return Response.json({
        keys: [
          {
            ...(isLegacy ? legacy : production).publicKey.export({
              format: 'jwk',
            }),
            kid: isLegacy
              ? 'legacy-cutover-fixture'
              : 'production-cutover-fixture',
            alg: 'RS256',
            use: 'sig',
          },
        ],
      });
    };
    const app = new Hono();
    app.use('*', clerkMigrationMiddleware());
    app.get('/', (c) => {
      const auth = getAuth(c);
      return auth?.userId
        ? c.json({ id: auth.userId, legacy: c.get('legacyClerkAuth') })
        : c.json({}, 401);
    });
    const previous = token(
      legacy,
      'legacy-cutover-fixture',
      `https://${legacyHost}`,
      'user_previous',
    );
    const current = token(
      production,
      'production-cutover-fixture',
      'https://clerk.example.com',
      'user_current',
    );
    const request = (jwt: string) =>
      app.request('https://api.example.com/', {
        headers: { Authorization: `Bearer ${jwt}` },
      });
    const first = await request(previous);
    assert.deepEqual(
      await first.json(),
      {
        id: 'user_previous',
        legacy: true,
      },
      JSON.stringify({ keyFetches, fetchCalls, headers: [...first.headers] }),
    );
    assert.deepEqual(await (await request(current)).json(), {
      id: 'user_current',
      legacy: false,
    });
    assert.equal(keyFetches, 2, 'both instance keys are now in the SDK cache');

    process.env.CLERK_LEGACY_AUTH_UNTIL = new Date(
      Date.now() - 1_000,
    ).toISOString();
    assert.equal((await request(previous)).status, 401);
    assert.equal((await request(current)).status, 200);
    assert.equal(
      (
        await app.request('https://api.example.com/', {
          headers: { Cookie: `__session=${previous}` },
        })
      ).status,
      401,
    );
    const parts = current.split('.');
    parts[2] = (parts[2]![0] === 'a' ? 'b' : 'a') + parts[2]!.slice(1);
    assert.equal(
      (await request(parts.join('.'))).status,
      401,
      'a forged signature is rejected',
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('selects the old verifier only for its exact issuer during the cutover', () => {
  assert.equal(
    usesLegacyClerk(bearer({ iss: `https://${legacyHost}` }), environment, now),
    true,
  );
  for (const iss of [
    'https://clerk.example.com',
    'https://attacker.example',
    `https://${legacyHost}.attacker.example`,
    `http://${legacyHost}`,
    `https://${legacyHost}/`,
  ]) {
    assert.equal(usesLegacyClerk(bearer({ iss }), environment, now), false);
  }
});

test('legacy verification is opt-in and stops at its configured deadline', () => {
  const token = bearer({ iss: `https://${legacyHost}` });
  for (const overrides of [
    { CLERK_LEGACY_SECRET_KEY: undefined },
    { CLERK_LEGACY_PUBLISHABLE_KEY: undefined },
    { CLERK_LEGACY_AUTH_UNTIL: undefined },
    { CLERK_LEGACY_AUTH_UNTIL: 'invalid' },
    { CLERK_PUBLISHABLE_KEY: environment.CLERK_LEGACY_PUBLISHABLE_KEY },
  ]) {
    assert.equal(
      usesLegacyClerk(token, { ...environment, ...overrides }, now),
      false,
    );
  }
  assert.equal(
    usesLegacyClerk(
      token,
      environment,
      Date.parse(environment.CLERK_LEGACY_AUTH_UNTIL),
    ),
    false,
  );
});

test('malformed headers and Lucidity API keys do not select the legacy verifier', () => {
  for (const token of [
    undefined,
    '',
    'Bearer luc_existing_key',
    'Bearer x.y.z',
    bearer(null),
    bearer({}),
    bearer({ iss: 123 }),
    'Bearer ' + 'a'.repeat(16_384),
  ]) {
    assert.equal(usesLegacyClerk(token, environment, now), false);
  }
});
