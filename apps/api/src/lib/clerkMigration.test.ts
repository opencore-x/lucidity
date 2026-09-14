import test from 'node:test';
import assert from 'node:assert/strict';
import { usesLegacyClerk } from './clerkMigration.js';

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
