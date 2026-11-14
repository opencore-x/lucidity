import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Exercise the installed MCP and daemon together with fake identities and a disposable ledger.
const installed = process.argv[2] && resolve(process.argv[2]);
if (!installed || process.argv.length !== 3) throw new Error('Usage: node scripts/check-agent-messaging-package.mjs /path/to/installed/package');
const require = createRequire(join(installed, 'package.json'));
const load = path => import(pathToFileURL(path).href);
const { Client } = await load(require.resolve('@modelcontextprotocol/sdk/client/index.js'));
const { StdioClientTransport } = await load(require.resolve('@modelcontextprotocol/sdk/client/stdio.js'));
const { RuntimeStore, conversationKey } = await load(join(installed, 'dist/runtimeStore.js'));
const { AgentMessages } = await load(join(installed, 'dist/coding/agentMessages.js'));
const { createChatServer } = await load(join(installed, 'dist/chat/server.js'));
const { uuidv7 } = await load(require.resolve('uuidv7'));
const root = mkdtempSync(join(tmpdir(), 'lucidity-packaged-await-'));
const ledger = join(root, 'runtime.sqlite');
const configPath = join(root, 'config.json');
const config = { apiUrl: 'https://fixture.invalid', apiKey: 'luc_fixture_only', vaultPath: root };
let store, client, server, service, entered;
let account = 'fixture-owner', accepted = 0, awaitCalls = 0;
const agents = ['source', 'target', 'unrelated'].map(repoId => ({ repoId, mode: 'in-place', title: repoId,
  conversationId: conversationKey({ kind: 'code', repoId, mode: 'in-place' }), revision: '0', path: root, started: true }));
const openLedger = () => {
  store = new RuntimeStore(ledger);
  service = new AgentMessages({ store, account: () => account, allowInPlace: () => true,
    workspaces: { agentConversations: () => agents },
    enqueue(request) { accepted++; store.accept(request, { state: 'queued' }); } });
};
const openClient = async sourceId => {
  const connection = new Client({ name: 'packaged-await-check', version: '1' });
  try {
    await connection.connect(new StdioClientTransport({ command: process.execPath,
      args: [join(installed, 'bin/mcp.js')], cwd: root, stderr: 'pipe',
      env: { LUCIDITY_API_KEY: config.apiKey, LUCIDITY_API_URL: config.apiUrl,
        LUCIDITY_DAEMON_CONFIG_PATH: configPath, LUCIDITY_AGENT_SOURCE_ID: sourceId,
        LUCIDITY_VAULT_PATH: '', LUCIDITY_NOTES_PATH: '', LUCIDITY_RECALL_CONFIG_PATH: '' } }));
    return connection;
  } catch (error) { await connection.close(); throw error; }
};
const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: args });
  assert.notEqual(result.isError, true, JSON.stringify(result));
  assert.equal(result.content.length, 1);
  return JSON.parse(result.content[0].text);
};
const finish = (id, event) => store.append(id, { ...event, requestId: id });
const deadline = setTimeout(() => { console.error('Packaged await check timed out'); process.exit(1); }, 30_000);
try {
  execFileSync('git', ['init', '-q', '-b', 'dev'], { cwd: root });
  openLedger();
  const ids = agents.map(agent => service.sourceFor(agent));
  server = createChatServer({ config, token: 'fixture-token',
    executor: { name: 'disabled', run() { assert.fail('Package verification must never invoke a provider'); } },
    agents: { command(input, signal) {
      const pending = service.command(input, signal);
      if (input.action === 'await') { awaitCalls++; entered?.(); entered = undefined; }
      return pending;
    } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  writeFileSync(configPath, JSON.stringify({ ...config, chatPort: server.address().port }));
  writeFileSync(join(root, 'chat-token'), 'fixture-token');
  client = await openClient('');
  assert.equal((await client.listTools()).tools.some(tool => tool.name === 'await_agent_message'), false);
  await client.close(); client = await openClient(ids[0]);
  const catalog = (await client.listTools()).tools;
  const awaitTool = catalog.find(tool => tool.name === 'await_agent_message');
  assert.ok(awaitTool, 'Installed Code MCP must expose await_agent_message');
  assert.equal(awaitTool.inputSchema.properties.timeout_ms.maximum, 50_000);
  assert.equal(awaitTool.inputSchema.properties.sourceId, undefined);
  const send = { target_id: ids[1], request_id: uuidv7(), message: 'Fixture request; no provider execution.' };
  assert.equal((await call('send_agent_message', send)).status, 'queued');
  await call('send_agent_message', send); assert.equal(accepted, 1);
  assert.equal((await call('await_agent_message', { request_id: send.request_id, timeout_ms: 10 })).status, 'queued');
  const subscribed = new Promise(resolve => { entered = resolve; });
  const waiting = call('await_agent_message', { request_id: send.request_id, timeout_ms: 1000 });
  await subscribed;
  finish(send.request_id, { type: 'done', text: 'Linked fixture reply', sessionId: 'fixture' });
  assert.equal((await waiting).reply, 'Linked fixture reply');
  await client.close(); store.close(); openLedger(); client = await openClient(ids[0]);
  const recovered = await call('await_agent_message', { request_id: send.request_id, timeout_ms: 0 });
  assert.equal(recovered.requestId, send.request_id); assert.equal(recovered.reply, 'Linked fixture reply');
  for (const type of ['error', 'cancelled']) {
    const request_id = uuidv7();
    await call('send_agent_message', { ...send, request_id });
    finish(request_id, { type, ...(type === 'error' ? { message: 'Fixture failure', code: 'fixture' } : {}) });
    const result = await call('await_agent_message', { request_id, timeout_ms: 0 });
    assert.equal(result.status, type);
    if (type === 'error') assert.equal(result.error, 'Fixture failure');
  }
  await client.close(); client = await openClient(ids[2]);
  assert.equal((await client.callTool({ name: 'await_agent_message', arguments: { request_id: send.request_id, timeout_ms: 0 } })).isError, true);
  await client.close(); client = await openClient(ids[0]); account = 'different-owner';
  assert.equal((await client.callTool({ name: 'await_agent_message', arguments: { request_id: send.request_id, timeout_ms: 0 } })).isError, true);
  assert.equal(accepted, 3, 'Reconnect, duplicate sends and awaits cannot start extra work');
  console.log(JSON.stringify({ installed, passed: true, acceptedRequests: accepted, awaitCalls,
    checks: ['scoped catalog', 'pending timeout', 'linked completion', 'SQLite reopen and MCP reconnect', 'saved failure/cancellation', 'conversation/account access'],
    providerCalls: 0, liveRuntimeVerified: false }));
} finally {
  clearTimeout(deadline);
  await client?.close();
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  store?.close(); rmSync(root, { recursive: true, force: true });
}
