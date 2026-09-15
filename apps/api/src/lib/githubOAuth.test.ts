import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  githubOAuthConfig,
  openGitHubSecret,
  sealGitHubSecret,
} from './githubOAuth.js';

beforeEach(() => {
  process.env.GITHUB_CLIENT_ID = 'test-client';
  process.env.GITHUB_CLIENT_SECRET = 'test-secret';
  process.env.GITHUB_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString(
    'base64',
  );
});

test('tokens are randomized and authenticated against their user and connection', () => {
  const context = 'github-token:alice:connection-one';
  const encrypted = sealGitHubSecret('private-token', context);
  assert.notEqual(encrypted, sealGitHubSecret('private-token', context));
  assert.equal(openGitHubSecret(encrypted, context), 'private-token');
  assert.throws(() =>
    openGitHubSecret(encrypted, 'github-token:bob:connection-one'),
  );
  assert.throws(() =>
    openGitHubSecret(encrypted, 'github-token:alice:connection-two'),
  );
  const pieces = encrypted.split('.');
  const bytes = Buffer.from(pieces[3], 'base64url');
  bytes[0] ^= 1;
  pieces[3] = bytes.toString('base64url');
  assert.throws(() => openGitHubSecret(pieces.join('.'), context));
});

test('encryption cannot silently use a malformed or missing key', () => {
  for (const key of ['', 'not-base64', Buffer.alloc(16).toString('base64')]) {
    process.env.GITHUB_TOKEN_ENCRYPTION_KEY = key;
    assert.equal(githubOAuthConfig(), null);
    assert.throws(
      () => sealGitHubSecret('token', 'context'),
      /not available yet/,
    );
  }
});
