import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptanceCredentials } from './managed-ai-auth.mjs';

const now = 1_800_000_000_000;
const source = { claudeAiOauth: { accessToken: 'fixture-access', refreshToken: 'must-not-copy',
  expiresAt: now + 3_600_000, subscriptionType: 'max', scopes: ['user:inference'] }, otherCredential: 'must-not-copy-either' };

test('Claude acceptance keeps subscription access but cannot rotate the original refresh token', () => {
  const result = JSON.parse(acceptanceCredentials('claude', JSON.stringify(source), now));
  assert.equal(result.claudeAiOauth.accessToken, 'fixture-access');
  assert.equal(result.claudeAiOauth.subscriptionType, 'max');
  assert.deepEqual(result.claudeAiOauth.scopes, ['user:inference']);
  assert.equal(result.claudeAiOauth.refreshToken, undefined);
  assert.equal(result.otherCredential, undefined);
  assert.equal(source.claudeAiOauth.refreshToken, 'must-not-copy');
});

test('expired, nearly expired and incomplete Claude credentials stop before fixture setup', () => {
  for (const expiresAt of [undefined, 'tomorrow', now - 1, now + 1_800_000])
    assert.throws(() => acceptanceCredentials('claude', JSON.stringify({ claudeAiOauth: { ...source.claudeAiOauth, expiresAt } }), now), /30 more minutes/);
  assert.throws(() => acceptanceCredentials('claude', '{}', now), /30 more minutes/);
  assert.throws(() => acceptanceCredentials('claude', JSON.stringify({ claudeAiOauth: { ...source.claudeAiOauth, accessToken: '' } }), now), /30 more minutes/);
});

test('malformed authentication reports no credential contents', () => {
  assert.throws(() => acceptanceCredentials('claude', '{fixture-private-data', now), { message: 'Claude acceptance credentials are not valid JSON' });
});

test('Codex authentication retains its existing fixture format', () => {
  const raw = '{"tokens":{"access_token":"fixture-only"}}';
  assert.equal(acceptanceCredentials('codex', raw, now), raw);
  assert.throws(() => acceptanceCredentials('unknown', raw, now), /Unsupported/);
});
