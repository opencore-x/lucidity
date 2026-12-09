import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAgentTools } from './agents.js';

test('a wait the computer never answers returns pending, while other timeouts stay errors', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-mcp-await-'));
  const config = join(directory, 'config.json');
  writeFileSync(config, JSON.stringify({ chatPort: 12345, apiKey: 'fixture', apiUrl: 'https://fixture.invalid' }));
  writeFileSync(join(directory, 'chat-token'), 'private-token');
  const env = { LUCIDITY_AGENT_SOURCE_ID: 'a'.repeat(64), LUCIDITY_DAEMON_CONFIG_PATH: config,
    LUCIDITY_API_KEY: 'fixture', LUCIDITY_API_URL: 'https://fixture.invalid' };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  let failure: Error = new DOMException('timed out', 'TimeoutError');
  t.mock.method(globalThis, 'fetch', async () => { throw failure; });
  type Handler = (input: Record<string, unknown>) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>;
  const handlers = new Map<string, Handler>();
  registerAgentTools({ tool: (name: string, ...rest: unknown[]) => { handlers.set(name, rest.at(-1) as Handler); } } as unknown as McpServer);
  const request_id = '0190bd5e-6c3f-7abc-8def-000000000001';

  const waited = await handlers.get('await_agent_message')!({ request_id });
  assert.equal(waited.isError, undefined);
  const answer = JSON.parse(waited.content[0]!.text);
  assert.equal(answer.requestId, request_id);
  assert.equal(answer.status, 'pending');
  assert.match(answer.notice, /read_agent_message/);
  assert.equal((await handlers.get('read_agent_message')!({ request_id })).isError, true);

  failure = new TypeError('refused', { cause: { code: 'ECONNREFUSED' } });
  assert.equal((await handlers.get('await_agent_message')!({ request_id })).isError, true, 'a stopped computer is still reported');
});
