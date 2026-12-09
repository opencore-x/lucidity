import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createSecretStore, fileSecretStore, keychainSecretStore, type SecretStore } from './secretStore.js';
import { ClaudeTokenVault, TOKEN_LIFETIME_MS, findToken, redactTokens } from './claudeToken.js';

async function roundTrip(store: SecretStore) {
  assert.equal(await store.get('probe'), undefined);
  await store.set('probe', 'sk-ant-oat01-abc_DEF-123');
  assert.equal(await store.get('probe'), 'sk-ant-oat01-abc_DEF-123');
  await store.set('probe', 'replaced-value');
  assert.equal(await store.get('probe'), 'replaced-value');
  await store.delete('probe');
  assert.equal(await store.get('probe'), undefined);
  await assert.rejects(store.set('probe', 'has "quote"'), /cannot be stored/);
  await assert.rejects(store.set('Bad Name', 'x'), /Invalid secret name/);
}

test('the file store keeps owner-only files and round-trips values', async t => {
  const root = mkdtempSync(join(tmpdir(), 'secrets-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = fileSecretStore(join(root, 'secrets'));
  await roundTrip(store);
  await store.set('kept', 'value');
  assert.equal(statSync(join(root, 'secrets', 'kept')).mode & 0o777, 0o600);
  assert.equal(statSync(join(root, 'secrets')).mode & 0o777, 0o700);
});

test('macOS Keychain round-trips a value without it appearing in the config directory', { skip: process.platform !== 'darwin' }, async t => {
  const service = `my.lucidity.test.${randomUUID()}`, store = keychainSecretStore(service);
  t.after(() => store.delete('probe'));
  await roundTrip(store);
});

test('other platforms fall back to the file store', () => {
  assert.ok(createSecretStore('/nonexistent', 'linux'));
});

test('the vault keeps one token per account, applies the first account\'s, and expires created tokens only', async () => {
  const data = new Map<string, string>();
  const applied: Array<[string, string | undefined]> = [];
  const secrets: SecretStore = { get: async n => data.get(n), set: async (n, v) => { data.set(n, v); }, delete: async n => { data.delete(n); } };
  const token = `sk-ant-oat01-${'a'.repeat(80)}`, other = `sk-ant-oat01-${'c'.repeat(80)}`;
  const work = '0198a1b2-0000-7000-8000-000000000001';
  const vault = new ClaudeTokenVault(secrets, (id, t) => { applied.push([id, t]); }, () => 1_000);
  await vault.load(['current', work]);
  assert.equal(applied.length, 0);
  await vault.save('current', token);
  await vault.save(work, other, true);
  assert.deepEqual(vault.info('current'), { savedAt: 1_000, expiresAt: 1_000 + TOKEN_LIFETIME_MS });
  assert.deepEqual(vault.info(work), { savedAt: 1_000 }, 'a pasted token has no known expiry');
  const restarted = new ClaudeTokenVault(secrets, (id, t) => { applied.push([id, t]); });
  await restarted.load(['current', work]);
  assert.equal(restarted.get('current'), token);
  assert.equal(restarted.get(work), other);
  assert.deepEqual(restarted.info(work), { savedAt: 1_000 });
  assert.equal(restarted.info('current')?.expiresAt, 1_000 + TOKEN_LIFETIME_MS);
  await vault.clear('current');
  assert.equal(vault.info('current'), undefined);
  assert.deepEqual(applied.at(-1), ['current', undefined]);
  await vault.clear(work);
  assert.equal(data.size, 0);
});

test('a token is found whole and hidden even while it is half printed', () => {
  const token = `sk-ant-oat01-${'b'.repeat(90)}`;
  assert.equal(findToken(`Your OAuth token:\r\n${token}\r\nStore it safely`), token);
  assert.equal(findToken('sk-ant-oat01-short'), undefined);
  assert.equal(redactTokens(`token ${token} done`), 'token [token hidden] done');
  assert.equal(redactTokens('half sk-ant-oat01-bbbb'), 'half [token hidden]');
});

test('a pasted token with a creation date expires a year after it, and never in the future', async () => {
  const data = new Map<string, string>();
  const secrets: SecretStore = { kind: 'file', get: async n => data.get(n), set: async (n, v) => { data.set(n, v); }, delete: async n => { data.delete(n); } };
  const vault = new ClaudeTokenVault(secrets, () => {}, () => 10_000_000);
  assert.equal(vault.storage, 'file');
  await vault.save('current', `sk-ant-oat01-${'a'.repeat(80)}`, true, 4_000_000);
  assert.deepEqual(vault.info('current'), { savedAt: 4_000_000, expiresAt: 4_000_000 + TOKEN_LIFETIME_MS });
  await vault.save('current', `sk-ant-oat01-${'a'.repeat(80)}`, true, 99_000_000);
  assert.equal(vault.info('current')?.savedAt, 10_000_000);
  const restarted = new ClaudeTokenVault(secrets);
  await restarted.load(['current']);
  assert.equal(restarted.info('current')?.expiresAt, 10_000_000 + TOKEN_LIFETIME_MS);
});
