import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// The tool module reads LUCIDITY_API_KEY when it loads, so set it first.
process.env.LUCIDITY_API_KEY ??= 'luc_test_key_not_a_real_credential';
const { automationRequest } = await import('./automations.js');

test('automation MCP calls only the local authenticated daemon and forwards structured errors', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-mcp-auto-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'config.json');
  writeFileSync(
    path,
    JSON.stringify({
      chatPort: 12345,
      apiKey: process.env.LUCIDITY_API_KEY ?? 'test',
    }),
  );
  writeFileSync(join(dir, 'chat-token'), 'test-local-token');
  const body = { kind: 'getAutomations', runId: 'existing' };
  const request: typeof fetch = async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:12345/automations');
    assert.equal(options?.redirect, 'error');
    assert.equal(
      new Headers(options?.headers).get('Authorization'),
      'Bearer test-local-token',
    );
    assert.deepEqual(JSON.parse(String(options?.body)), body);
    return Response.json({ runs: [] });
  };
  assert.deepEqual(await automationRequest(body, path, request), { runs: [] });
  await assert.rejects(
    automationRequest(body, path, async () =>
      Response.json({ error: 'Job already running' }, { status: 400 }),
    ),
    /Job already running/,
  );
  writeFileSync(
    path,
    JSON.stringify({
      chatPort: 'https://other.test',
      apiKey: process.env.LUCIDITY_API_KEY ?? 'test',
    }),
  );
  await assert.rejects(automationRequest(body, path, request), /Invalid local/);
});
