import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDER_ERROR_KINDS, providerErrorHint } from './providerErrors.js';

test('an expired Claude sign-in points to AI accounts, with the token route only where the app has it', () => {
  const phone = providerErrorHint('sign_in', 'claude');
  assert.match(phone, /Claude’s sign-in on your computer has expired/);
  assert.match(phone, /Settings, then AI accounts, and sign in again/);
  assert.doesNotMatch(phone, /token/);
  const desktop = providerErrorHint('sign_in', 'claude', { tokenSignIn: true });
  assert.match(desktop, /create a one-year token so it stays signed in, or sign in again/);
});

test('other providers keep the original sign-in text', () => {
  assert.equal(providerErrorHint('sign_in', 'codex'), 'Sign in to Codex on your computer, then send again.');
  assert.equal(providerErrorHint('sign_in', 'codex', { tokenSignIn: true }), 'Sign in to Codex on your computer, then send again.');
});

test('every kind still has a hint, and the connection one names the internet', () => {
  for (const kind of PROVIDER_ERROR_KINDS) assert.ok(providerErrorHint(kind, 'claude').length > 10);
  assert.match(providerErrorHint('connection', 'claude'), /internet connection/);
});
