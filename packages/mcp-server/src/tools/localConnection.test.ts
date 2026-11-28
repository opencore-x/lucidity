import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { localConnectionStatus } from './localConnection.js';

test('diagnostics make no request with missing or invalid configuration', async t => {
  const never: typeof fetch = async () => { assert.fail('must not request'); };
  assert.equal((await localConnectionStatus({}, never)).configuration, 'missing');
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-mcp-health-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'config.json');
  const env = { LUCIDITY_DAEMON_CONFIG_PATH: path };
  assert.equal((await localConnectionStatus(env, never)).configuration, 'unreadable');
  writeFileSync(path, JSON.stringify({ chatPort: 'https://external.invalid' }));
  assert.equal((await localConnectionStatus(env, never)).configuration, 'invalid_port');
});

test('health is loopback-only, bounded, credential-free and separate from account authentication', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-mcp-health-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'config.json');
  writeFileSync(path, JSON.stringify({ chatPort: 54321, apiKey: 'private-key', apiUrl: 'https://private.invalid' }));
  writeFileSync(join(directory, 'chat-token'), 'private-token');
  const env = { LUCIDITY_DAEMON_CONFIG_PATH: path, LUCIDITY_API_KEY: 'other-key', LUCIDITY_API_URL: 'https://private.invalid' };
  const result = await localConnectionStatus(env, async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:54321/health');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.ok(init?.signal);
    assert.equal(init?.body, undefined);
    assert.equal(init?.headers, undefined);
    return Response.json({ ok: true });
  });
  assert.equal(result.endpoint, 'healthy');
  assert.equal(result.authenticated, false);
  assert.equal('account' in result && result.account, 'mismatch');
  assert.doesNotMatch(JSON.stringify(result), /private-key|other-key|private-token|private.invalid|config.json/);
  for (const [error, expected] of [[new DOMException('secret', 'TimeoutError'), 'timeout'],
    [new TypeError('secret', { cause: { code: 'ECONNREFUSED' } }), 'connection_refused'],
    [new TypeError('secret', { cause: { code: 'EPERM' } }), 'access_denied']] as const)
    assert.equal((await localConnectionStatus(env, async () => { throw error; })).endpoint, expected);
  assert.equal((await localConnectionStatus(env, async () => new Response('bad'))).endpoint, 'invalid_response');
  assert.equal((await localConnectionStatus(env, async () => new Response('restart', { status: 503 }))).endpoint, 'http_error');
});
