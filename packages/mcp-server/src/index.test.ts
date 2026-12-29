import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createServer } from 'node:http';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Every test here starts real server processes through tsx. One start took 2s on an idle
// Mac mini and 7s with eight suites running at once, when the four-start tests took up to
// 29s and overran their old 15s limit. These limits are only there to catch a hang.
const hangGuard = { timeout: 90_000 };

/** Exercise the real entry point from outside the repo, as a desktop client does.
 * Fake credentials and isolated vaults keep tests away from the user's data. */
async function connect(
  t: TestContext,
  options: {
    notes?: boolean;
    memory?: boolean;
    apiUrl?: string;
    daemonConfig?: string;
    recallConfig?: string;
    recallRepoId?: string;
    worktrees?: boolean;
    /** Register the title or summary tools, as the daemon does for a whole conversation. */
    titleTools?: boolean;
    summaryTools?: boolean;
    /** The ids of the turn running now, as the daemon publishes them in the turn-ids file. */
    turn?: { title?: string; summary?: string; taskSchedule?: string; workerNaming?: string };
    taskRunContext?: { repoId: string; computerId: string; workerId?: string };
    agentSourceId?: string;
    orchestrationMode?: string;
    clientName?: string;
  } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-mcp-'));
  const turnIdsFile = join(root, 'turn-ids.json');
  const publishTurn = (turn: NonNullable<typeof options.turn>) => writeFileSync(turnIdsFile, JSON.stringify(turn));
  publishTurn(options.turn ?? {});
  const client = new Client({
    name: options.clientName ?? 'lucidity-mcp-test',
    version: '1.0.0',
  });
  t.after(async () => {
    try {
      await client.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      '--import',
      import.meta.resolve('tsx'),
      fileURLToPath(new URL('./index.ts', import.meta.url)),
    ],
    cwd: root,
    env: {
      LUCIDITY_API_KEY: 'luc_test_key_not_a_real_credential',
      LUCIDITY_API_URL: options.apiUrl ?? 'http://127.0.0.1:1',
      LUCIDITY_NOTES_PATH: options.notes ? root : '',
      LUCIDITY_VAULT_PATH: options.memory ? root : '',
      LUCIDITY_DAEMON_CONFIG_PATH: options.daemonConfig ?? '',
      LUCIDITY_RECALL_CONFIG_PATH: options.recallConfig ?? '',
      LUCIDITY_RECALL_REPO_ID: options.recallRepoId ?? '',
      LUCIDITY_WORKTREE_TOOLS: options.worktrees ? '1' : '',
      LUCIDITY_TURN_IDS_FILE: turnIdsFile,
      LUCIDITY_TASK_RUN_CONTEXT: JSON.stringify(options.taskRunContext ?? null),
      LUCIDITY_TITLE_TOOLS: options.titleTools ? '1' : '',
      LUCIDITY_SUMMARY_TOOLS: options.summaryTools ? '1' : '',
      LUCIDITY_AGENT_SOURCE_ID: options.agentSourceId ?? '',
      LUCIDITY_ORCHESTRATION_MODE: options.orchestrationMode ?? '',
      // Never let a test save note versions under the real ~/.lucidity.
      LUCIDITY_NOTE_HISTORY_DIR: join(root, '.note-history'),
    },
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  try {
    await client.connect(transport);
  } catch (error) {
    throw new Error(`MCP startup failed: ${stderr}`, { cause: error });
  }
  return { client, root, publishTurn };
}

/** Exercise the exact recipe advertised to orchestration callers, using real MCP envelopes. */
function emitAsAdvertised(description: string, result: unknown) {
  const recipe = description.match(/`(text\([^`]+)`/)?.[1];
  assert.ok(recipe, 'the rendered declaration must include the single-payload recipe');
  const output: string[] = [];
  runInNewContext(recipe, { result, text: (value: unknown) => output.push(JSON.stringify(value)) }, { timeout: 1000 });
  assert.equal(output.length, 1);
  return JSON.parse(output[0]!);
}

test('agent webhook setup uses the hosted API and keeps signing secrets out of tools', hangGuard, async t => {
  const id = '0190bd5e-6c3f-7abc-8def-000000000001';
  const input = { name: 'Signups', eventType: 'user.created', message: 'New signup' };
  const rule = { ...input, id, endpointPath: `/webhooks/automations/${id}`, enabled: false,
    hasSecret: false, verifiedAt: null, lastDeliveryAt: null, push: false };
  const requests: { method: string | undefined; path: string | undefined; body: unknown }[] = [];
  const api = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer luc_test_key_not_a_real_credential');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ method: req.method, path: req.url, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.method === 'GET' ? [rule] : rule));
  });
  await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
  t.after(() => { api.closeAllConnections(); api.close(); });
  const address = api.address();
  assert.ok(address && typeof address !== 'string');
  const apiUrl = `http://127.0.0.1:${address.port}`;
  const { client } = await connect(t, { apiUrl, daemonConfig: '/offline/computer.json' });
  const list = await client.callTool({ name: 'list_webhook_automations', arguments: {} });
  assert.match(JSON.stringify(list.content), new RegExp(`${apiUrl}${rule.endpointPath}`));
  const readState = (response: typeof list) => {
    assert.ok(Array.isArray(response.content));
    const [item] = response.content;
    assert.ok(item?.type === 'text');
    return JSON.parse(item.text)[0].setupState;
  };
  assert.equal(readState(list), 'needs_secret');
  const invalid = await client.callTool({ name: 'manage_webhook_automation', arguments: {
    command: { action: 'create', input: { ...input, secret: 'fixture' } },
  } });
  assert.equal(invalid.isError, true);
  const created = await client.callTool({ name: 'manage_webhook_automation', arguments: { command: { action: 'create', input } } });
  assert.notEqual(created.isError, true);
  for (const [patch, expected] of [
    [{ hasSecret: true, push: true }, 'awaiting_signed_test'],
    [{ verifiedAt: '2026-12-15T10:00:00Z' }, 'verified_paused'],
    [{ enabled: true }, 'enabled'],
  ] as const) {
    Object.assign(rule, patch);
    const refreshed = await client.callTool({ name: 'list_webhook_automations', arguments: {} });
    assert.equal(readState(refreshed), expected);
  }
  assert.deepEqual(requests, [
    { method: 'GET', path: '/api/webhook-automations', body: null },
    { method: 'POST', path: '/api/webhook-automations', body: input },
    ...Array(3).fill({ method: 'GET', path: '/api/webhook-automations', body: null }),
  ]);
});

test('orchestration mode scopes automatic delegation and leaves explicit lifecycle controls alone', hangGuard, async t => {
  for (const orchestrationMode of ['orchestrator', 'direct', 'worker']) {
    const { client } = await connect(t, { daemonConfig: 'fixture', worktrees: true, agentSourceId: 'a'.repeat(64), orchestrationMode });
    const tools = (await client.listTools()).tools;
    const tool = (name: string) => tools.find(item => item.name === name);
    for (const name of ['list_agents', 'list_queued_messages', 'read_agent_message']) assert.ok(tool(name));
    assert.match(tool('manage_worktree')!.description!, /Only when the user explicitly asks/);
    assert.equal(!!tool('checkpoint_worker'), orchestrationMode === 'orchestrator');
    assert.equal(!!tool('rename_worker'), orchestrationMode === 'orchestrator');
    assert.equal(!!tool('stop_agent_turn'), orchestrationMode === 'orchestrator');
    assert.equal(!!tool('send_agent_message'), orchestrationMode !== 'direct');
    if (orchestrationMode === 'direct') assert.doesNotMatch(tool('create_worktree')!.description!, /send_agent_message/);
    for (const name of ['create_worktree', 'send_agent_message']) {
      if (name === 'send_agent_message' && orchestrationMode === 'direct') continue;
      const description = tool(name)!.description!;
      if (orchestrationMode === 'orchestrator') {
        assert.match(description, /automatically .*authorized independent work or long-running jobs in the same repository/);
        assert.match(description, /owner overrides and normal safeguards/);
      } else {
        assert.match(description, /the user asks/);
        assert.doesNotMatch(description, /long-running jobs/);
      }
    }
  }
});

test('agent tools expose bounded inputs and one payload through real MCP stdio', hangGuard, async t => {
  const root = mkdtempSync(join(tmpdir(), 'agent-stdio-'));
  const sourceId = 'a'.repeat(64), targetId = 'b'.repeat(64);
  const requestId = '0190bd5e-6c3f-7abc-8def-000000000001';
  const bodies: any[] = [];
  let pairedKey = 'luc_test_key_not_a_real_credential';
  const config = join(root, 'config.json');
  let port: number;
  const saveConfig = () => writeFileSync(config, JSON.stringify({ apiKey: pairedKey, apiUrl: 'http://127.0.0.1:1', chatPort: port }));
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString()); bodies.push(body);
    assert.equal(req.url, '/agents'); assert.equal(req.headers.authorization, 'Bearer local-token');
    assert.equal(req.headers['x-lucidity-account'], createHash('sha256').update('http://127.0.0.1:1\nluc_test_key_not_a_real_credential').digest('hex'));
    assert.equal(body.sourceId, sourceId, 'source is supplied by Code wiring, never a tool argument');
    res.setHeader('Content-Type', 'application/json');
    if (body.offset === 42) { pairedKey = 'changed'; saveConfig(); }
    res.end(JSON.stringify(body.action === 'models'
      ? { provider: body.provider, models: [{ id: 'fixture-model', label: 'Fixture', efforts: ['high'], isDefault: true }], notice: 'No agent started.' }
      : body.action === 'list'
      ? { currentAgentId: sourceId, nextRequestId: requestId, agents: [{ id: targetId, repoId: 'repo', title: 'Worker', provider: 'claude',
          parent: { agentId: sourceId, title: 'Main checkout' } }], coverage: 'Existing Code conversations', nextOffset: 10 }
      : { requestId: body.requestId, sourceId, targetId, status: body.action === 'send' ? 'queued' : 'done',
          ...(['read', 'await'].includes(body.action) ? { reply: 'Review result', nextOffset: 12000 } : {}), notice: 'Agent statement, not verified truth.' }));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); port = (server.address() as any).port;
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(root, { recursive: true, force: true }); });
  saveConfig(); writeFileSync(join(root, 'chat-token'), 'local-token');
  const disabled = await connect(t, { daemonConfig: config });
  assert.equal((await disabled.client.listTools()).tools.some(tool => ['list_agents', 'finish_agent_exchange'].includes(tool.name)), false);
  const { client } = await connect(t, { daemonConfig: config, agentSourceId: sourceId });
  const tools = (await client.listTools()).tools;
  const list = tools.find(tool => tool.name === 'list_agents')!;
  assert.equal((list.inputSchema.properties!.limit as any).maximum, 20);
  assert.match(list.description!, /1-20/);
  const send = tools.find(tool => tool.name === 'send_agent_message')!;
  assert.equal(send.inputSchema.properties!.source_id, undefined);
  assert.equal((send.inputSchema.properties!.message as any).maxLength, 6000);
  assert.match(send.description!, /Only when the user asks/);
  assert.match(send.description!, /nextRequestId/);
  assert.match(send.description!, /Only the current parent/);
  assert.match(send.description!, /active execution budget/);
  assert.doesNotMatch(send.description!, /3 rounds, the first message/);
  const finish = tools.find(tool => tool.name === 'finish_agent_exchange')!;
  assert.deepEqual((finish.inputSchema.properties!.reason as { enum: string[] }).enum,
    ['completed', 'blocked', 'approval']);
  assert.equal(send.annotations?.readOnlyHint, false);
  assert.equal((send.inputSchema.properties!.steer as any).type, 'boolean');
  assert.equal((send.inputSchema.properties!.batch as any).type, 'boolean');
  const queued = tools.find(tool => tool.name === 'list_queued_messages')!;
  assert.equal(queued.annotations?.readOnlyHint, true);
  assert.match(queued.description!, /before saying you do not know what to change/);
  assert.equal((await client.callTool({ name: 'list_agents', arguments: { limit: 21 } })).isError, true);
  assert.equal(bodies.length, 0);
  const listed = await client.callTool({ name: 'list_agents', arguments: {} });
  assert.equal(listed.structuredContent, undefined); assert.equal((listed.content as any[]).length, 1);
  const data = JSON.parse((listed.content as any)[0].text);
  assert.equal(data.agents[0].id, targetId); assert.equal(data.coverage, 'Existing Code conversations'); assert.equal(data.nextOffset, 10);
  assert.deepEqual(data.agents[0].parent, { agentId: sourceId, title: 'Main checkout' });
  const input = { target_id: targetId, request_id: data.nextRequestId, message: 'Review this change.',
    images: [{ requestId, imageIndex: 0, caption: 'Settings screenshot' }],
    context: { taskId: requestId, commentIds: [requestId], baseRevision: '1234567', constraints: ['Read only'], outcome: 'Findings',
      sources: [{ href: 'lucidity://fixture/source', authority: 'original', coverage: 'Partial' }] } };
  for (let i = 0; i < 2; i++) {
    const response = await client.callTool({ name: 'send_agent_message', arguments: input });
    assert.equal(response.isError, undefined);
    assert.equal(JSON.parse((response.content as any)[0].text).status, 'queued');
  }
  assert.deepEqual(bodies[1], bodies[2], 'retry keeps the same request ID and sender');
  assert.deepEqual(bodies[1].context, input.context);
  assert.deepEqual(bodies[1].images, input.images);
  assert.ok(tools.some(tool => tool.name === 'list_agent_images'));
  assert.equal(Object.hasOwn(bodies[1], 'initialSettings'), false, 'old callers preserve defaults');
  // A turn made by `continuation` cannot follow up, and every reply gets a turn without it.
  assert.equal(send.inputSchema.properties!.continuation, undefined);
  assert.equal((await client.callTool({ name: 'send_agent_message', arguments: { ...input, continuation: { nextAction: 'Answer it.' } } })).isError, undefined);
  assert.equal(Object.hasOwn(bodies.at(-1), 'continuation'), false);
  // Only an explicit assignment can move a Worker, so a plain send must not carry the field.
  assert.equal((send.inputSchema.properties!.assign as any).type, 'boolean');
  assert.equal(Object.hasOwn(bodies[1], 'assign'), false);
  assert.equal((await client.callTool({ name: 'send_agent_message', arguments: { ...input, assign: true } })).isError, undefined);
  assert.equal(bodies.at(-1).assign, true);
  const models = tools.find(tool => tool.name === 'list_agent_models')!;
  assert.equal(models.annotations?.readOnlyHint, true);
  assert.equal((await disabled.client.listTools()).tools.some(tool => tool.name === 'list_agent_models'), false);
  const discovered = await client.callTool({ name: 'list_agent_models', arguments: { provider: 'claude' } });
  assert.equal(discovered.structuredContent, undefined);
  assert.equal((discovered.content as any[]).length, 1);
  assert.equal(JSON.parse((discovered.content as any)[0].text).models[0].id, 'fixture-model');
  assert.deepEqual(bodies.at(-1), { action: 'models', provider: 'claude', sourceId });
  const initialSettings = { provider: 'claude', model: 'fixture-model', effort: 'high' };
  const explicit = { ...input, request_id: '0190bd5e-6c3f-7abc-8def-000000000002', initial_settings: initialSettings };
  for (let i = 0; i < 2; i++) {
    assert.equal((await client.callTool({ name: 'send_agent_message', arguments: explicit })).isError, undefined);
  }
  assert.deepEqual(bodies.at(-1), bodies.at(-2));
  assert.deepEqual(bodies.at(-1).initialSettings, initialSettings);
  const beforeInvalid = bodies.length;
  for (const initial_settings of [{}, { model: 'fixture-model' }, { provider: 'other' },
    { provider: 'claude', model: '' }, { provider: 'codex', effort: '' }, { provider: 'claude', unexpected: true }]) {
    assert.equal((await client.callTool({ name: 'send_agent_message', arguments: { ...explicit, initial_settings } })).isError, true);
  }
  assert.equal((await client.callTool({ name: 'list_agent_models', arguments: { provider: 'other' } })).isError, true);
  assert.equal(bodies.length, beforeInvalid, 'invalid selection never reaches the daemon');
  assert.equal((await client.callTool({ name: 'send_agent_message', arguments: { ...explicit,
    initial_settings: { provider: 'codex' } } })).isError, undefined);
  assert.deepEqual(bodies.at(-1).initialSettings, { provider: 'codex' }, 'omitted model and effort stay omitted');
  const read = await client.callTool({ name: 'read_agent_message', arguments: { request_id: requestId } });
  const reply = JSON.parse((read.content as any)[0].text);
  assert.equal(reply.reply, 'Review result'); assert.equal(reply.requestId, requestId); assert.equal(reply.nextOffset, 12000);
  const waited = await client.callTool({ name: 'await_agent_message', arguments: { request_id: requestId, timeout_ms: 50 } });
  assert.equal(waited.structuredContent, undefined);
  assert.equal((waited.content as any[]).length, 1);
  assert.equal(JSON.parse((waited.content as any)[0].text).reply, 'Review result');
  assert.equal(bodies.at(-1).action, 'await');
  assert.equal(bodies.at(-1).timeoutMs, 50);
  assert.equal((await client.callTool({ name: 'await_agent_message', arguments: { request_id: requestId, timeout_ms: 50001 } })).isError, true);
  assert.equal((await client.callTool({ name: 'finish_agent_exchange', arguments: { reason: 'approval' } })).isError, undefined);
  assert.deepEqual(bodies.at(-1), { action: 'finish-exchange', sourceId, reason: 'approval' });
  assert.ok(!tools.some(tool => tool.name === 'checkpoint_worker'));
  const coordinator = await connect(t, { daemonConfig: config, agentSourceId: sourceId, orchestrationMode: 'orchestrator' });
  const checkpoint = { worker_id: requestId, repo_id: 'repo', task_id: explicit.request_id, context: 'Finish tests on feature.' };
  assert.equal((await coordinator.client.callTool({ name: 'checkpoint_worker', arguments: { ...checkpoint, context: ' ' } })).isError, true);
  assert.equal((await coordinator.client.callTool({ name: 'checkpoint_worker', arguments: checkpoint })).isError, undefined);
  assert.deepEqual(bodies.at(-1), { action: 'checkpoint', sourceId, workerId: requestId, repoId: 'repo',
    taskId: explicit.request_id, context: checkpoint.context });
  const rename = { worker_id: requestId, repo_id: 'repo', title_version: 'c'.repeat(64), title: 'Test queue recovery' };
  const beforeRename = bodies.length;
  assert.equal((await coordinator.client.callTool({ name: 'rename_worker', arguments: rename })).isError, true);
  const stop = { worker_id: requestId, repo_id: 'repo', request_id: explicit.request_id, reason: 'Pause for review' };
  assert.equal((await coordinator.client.callTool({ name: 'stop_agent_turn', arguments: stop })).isError, true);
  coordinator.publishTurn({ workerNaming: explicit.request_id });
  assert.equal((await coordinator.client.callTool({ name: 'rename_worker', arguments: { ...rename, title: 'Two\nlines' } })).isError, true);
  assert.equal((await coordinator.client.callTool({ name: 'stop_agent_turn', arguments: { ...stop, reason: 'x'.repeat(501) } })).isError, true);
  assert.equal(bodies.length, beforeRename, 'missing turn authorization and invalid input never reach the daemon');
  assert.equal((await coordinator.client.callTool({ name: 'rename_worker', arguments: rename })).isError, undefined);
  assert.deepEqual(bodies.at(-1), { action: 'rename-worker', sourceId, workerId: requestId, repoId: rename.repo_id,
    titleVersion: rename.title_version, title: rename.title, turnToken: explicit.request_id });
  assert.equal((await coordinator.client.callTool({ name: 'stop_agent_turn', arguments: stop })).isError, undefined);
  assert.deepEqual(bodies.at(-1), { action: 'stop-agent-turn', sourceId, workerId: requestId, repoId: stop.repo_id,
    requestId: stop.request_id, reason: stop.reason, turnToken: explicit.request_id });
  const changed = await client.callTool({ name: 'read_agent_message', arguments: { request_id: requestId, offset: 42 } });
  assert.equal(changed.isError, true); assert.doesNotMatch((changed.content as any)[0].text, /Review result/);
  const count = bodies.length;
  assert.equal((await client.callTool({ name: 'list_agents', arguments: {} })).isError, true);
  assert.equal(bodies.length, count, 'stale-account clients cannot send another request');
});

test('private recall is opt-in and searches then reads sources through stdio', hangGuard, async t => {
  const root = mkdtempSync(join(tmpdir(), 'recall-stdio-'));
  const bodies: any[] = [];
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString()); bodies.push(body);
    assert.equal(req.url, '/recall'); assert.equal(req.headers.authorization, 'Bearer local-token');
    if (body.action === 'memory') assert.equal(req.headers['x-lucidity-memory-turn'], 'trusted-turn');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body.action === 'search' ? { hits: [{ id: 'original', revision: 'one', excerpt: 'Keep our architecture.', authority: 'original', speaker: 'user', href: 'lucidity://recall/source?id=original&revision=one' },
        { id: 'topic', revision: 'two', excerpt: 'Generated navigation.', authority: 'derived' }], nextOffset: 8,
        coverage: [{ source: 'conversations', status: 'partial', detail: 'Unimported history is excluded.' }] }
      : { status: 'available', document: { id: 'original', text: 'Keep our architecture.', speaker: 'user' } }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(root, { recursive: true, force: true }); });
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ apiKey: 'luc_test_key_not_a_real_credential', apiUrl: 'http://127.0.0.1:1', chatPort: (server.address() as any).port }));
  writeFileSync(join(root, 'chat-token'), 'local-token');
  const disabled = await connect(t);
  assert.equal((await disabled.client.listTools()).tools.some(tool => tool.name === 'search_conversations'), false);
  const enabled = await connect(t, { recallConfig: config, turn: { summary: 'trusted-turn' } });
  assert.equal((await enabled.client.listTools()).tools.some(tool => tool.name === 'search_conversations'), true);
  const declarations = (await enabled.client.listTools()).tools;
  for (const name of ['search_conversations', 'search_personal_context', 'recall_project', 'read_memory']) {
    const tool = declarations.find(tool => tool.name === name)!;
    const maximum = name === 'read_memory' ? 100 : 20;
    const limit = tool.inputSchema.properties!.limit as { minimum: number; maximum: number; type: string; description: string };
    assert.equal(limit.minimum, 1);
    assert.equal(limit.maximum, maximum);
    assert.equal(limit.type, 'integer');
    assert.match(limit.description, new RegExp(`1-${maximum}`));
    // Some agent declaration renderers retain descriptions but drop JSON Schema bounds.
    assert.match(tool.description!, new RegExp(`1-${maximum}`));
    const error = { isError: true, content: [{ type: 'text', text: 'Source unavailable.' }] };
    assert.deepEqual(emitAsAdvertised(tool.description!, error), { isError: true, data: error.content });
  }
  for (const limit of [0, 21, 1.5]) {
    const rejected = await enabled.client.callTool({ name: 'search_conversations', arguments: { query: 'architecture', limit } });
    assert.equal(rejected.isError, true);
  }
  assert.equal(bodies.length, 0, 'invalid limits never reach the daemon');
  for (const name of ['remember', 'correct_memory']) {
    const tool = declarations.find(tool => tool.name === name)!;
    const pinned = tool.inputSchema.properties!.pinned as { type: string; description: string };
    assert.equal(pinned.type, 'boolean');
    assert.match(pinned.description, /only when asked/);
    assert.match(tool.description!, /pinned/);
  }

  const remembered = await enabled.client.callTool({ name: 'remember', arguments: {
    key: 'Architecture', fact: 'Keep our architecture.', currentSourceQuote: 'Keep our architecture.', requestId: 'guessed-turn' } });
  assert.ok(!remembered.isError);
  assert.equal(bodies.at(-1).command.currentSourceQuote, 'Keep our architecture.');
  assert.equal(bodies.at(-1).command.requestId, undefined);
  assert.equal(bodies.at(-1).requestId, undefined);
  bodies.length = 0;

  const search = await enabled.client.callTool({ name: 'search_conversations', arguments: { query: 'architecture' } });
  assert.equal(search.isError, undefined, JSON.stringify(search));
  const description = declarations.find(tool => tool.name === 'search_conversations')!.description!;
  const shown = emitAsAdvertised(description, search);
  assert.deepEqual(shown, { isError: false, data: search.structuredContent });
  assert.equal((shown.data as any).hits[0].speaker, 'user');
  assert.equal(JSON.stringify(shown).split('Keep our architecture.').length - 1, 1);
  const fallback = emitAsAdvertised(description, { content: search.content });
  assert.deepEqual(JSON.parse(fallback.data[0].text), search.structuredContent);
  const read = await enabled.client.callTool({ name: 'read_recall_source', arguments: { id: 'original', revision: 'one' } });
  assert.equal(read.isError, undefined, JSON.stringify(read));
  assert.equal((read.structuredContent as any).document.speaker, 'user');
  assert.deepEqual(emitAsAdvertised(declarations.find(tool => tool.name === 'read_recall_source')!.description!, read),
    { isError: false, data: read.structuredContent });
  assert.deepEqual(bodies, [{ action: 'search', query: { query: 'architecture' } }, { action: 'read', id: 'original', revision: 'one' }]);
  assert.deepEqual((search.structuredContent as any).effectiveScope, { repositories: 'all', defaulted: false });
  const searchTool = declarations.find(tool => tool.name === 'search_conversations')!;
  assert.deepEqual((searchTool.inputSchema.properties!.order as any).enum, ['relevance', 'newest']);
  assert.match(searchTool.description!, /order=newest and messagesOnly=true/);
  const latest = await enabled.client.callTool({ name: 'search_conversations', arguments: {
    query: 'billing', repoId: 'fixture/repo', order: 'newest', messagesOnly: true, offset: 3,
  } });
  assert.deepEqual(bodies.at(-1), { action: 'search', query: {
    query: 'billing', repoId: 'fixture/repo', order: 'newest', messagesOnly: true, offset: 3,
  } });
  assert.equal((latest.structuredContent as any).searchOrder, 'newest');
  assert.equal((latest.structuredContent as any).messagesOnly, true);
  const coding = await connect(t, { recallConfig: config, recallRepoId: 'flowbi/web-services' });
  const cases = [
    [{}, { repoId: 'flowbi/web-services' }, true],
    [{ allRepositories: false }, { repoId: 'flowbi/web-services' }, true],
    [{ repoId: 'other/repository' }, { repoId: 'other/repository' }, false],
    [{ allRepositories: true }, {}, false],
    [{ projectId: 'stable-project-id' }, { projectId: 'stable-project-id' }, false],
    [{ conversationId: 'saved-conversation' }, { conversationId: 'saved-conversation' }, false],
  ] as const;
  for (const [args, filters, defaulted] of cases) {
    const response = await coding.client.callTool({ name: 'search_conversations', arguments: { query: 'billing', ...args } });
    assert.deepEqual(bodies.at(-1), { action: 'search', query: { query: 'billing', ...filters } });
    const payload = response.structuredContent as any;
    assert.deepEqual(payload.effectiveScope, { repositories: 'repoId' in filters ? 'repository' : 'all', ...filters, defaulted });
    assert.deepEqual(JSON.parse((response.content as any)[0].text), payload);
    assert.deepEqual(emitAsAdvertised(description, response), { isError: false, data: payload });
  }
  const before = bodies.length;
  const invalid = await coding.client.callTool({ name: 'search_conversations', arguments: { query: 'billing', repoId: 'other/repository', allRepositories: true } });
  assert.equal(invalid.isError, true);
  assert.equal(bodies.length, before);
  for (const pinned of [true, false]) {
    await enabled.client.callTool({ name: 'correct_memory', arguments: {
      id: 'fixture-memory', expectedVersion: 1, fact: 'Keep replies concise.', pinned,
    } });
    const received: any = bodies.at(-1);
    assert.equal(received.action, 'memory');
    assert.equal(received.command.pinned, pinned);
    assert.equal(received.command.text, 'Keep replies concise.');
  }
});

test(
  'paired stdio clients discover automation tools and authenticate to their local daemon',
  hangGuard,
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'lucidity-mcp-daemon-'));
    const bodies: any[] = [];
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
      assert.equal(req.url, '/automations');
      assert.equal(req.headers.authorization, 'Bearer local-test-token');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ jobs: [{ name: 'Deck designer' }], runs: [] }));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    t.after(() => {
      server.close();
      rmSync(root, { recursive: true, force: true });
    });
    const port = (server.address() as { port: number }).port;
    const config = join(root, 'config.json');
    writeFileSync(
      config,
      JSON.stringify({
        apiKey: 'luc_test_key_not_a_real_credential',
        chatPort: port,
      }),
    );
    writeFileSync(join(root, 'chat-token'), 'local-test-token');
    const { client } = await connect(t, { daemonConfig: config });
    const { tools } = await client.listTools();
    for (const name of [
      'get_automations',
      'get_automation_run',
      'manage_automation',
    ])
      assert.ok(tools.some((tool) => tool.name === name));
    const result = await client.callTool({
      name: 'get_automations',
      arguments: {},
    });
    assert.ok(!result.isError);
    assert.match(JSON.stringify(result.content), /Deck designer/);
    const saved = await client.callTool({
      name: 'manage_automation',
      arguments: {
        command: {
          action: 'save',
          input: {
            workflow: 'agent',
            name: 'Morning plan',
            brief: 'Review my tasks',
            sources: ['tasks'],
            schedule: { frequency: 'weekdays', timezone: 'Asia/Kolkata' },
          },
        },
      },
    });
    assert.ok(!saved.isError);
    assert.equal(bodies.at(-1).kind, 'automation');
    assert.equal(bodies.at(-1).command.input.workflow, 'agent');
    assert.equal(bodies.at(-1).command.input.enabled, false);
    assert.equal(bodies.at(-1).command.input.reviewRequired, true);
    assert.equal(bodies.at(-1).command.input.schedule.frequency, 'weekdays');
  },
);

test(
  'stdio initialization exposes instructions and annotated tools without Claude configuration',
  hangGuard,
  async (t) => {
    const { client } = await connect(t);
    assert.equal(client.getServerVersion()?.name, 'lucidity');
    const instructions = client.getInstructions();
    assert.ok(instructions);
    assert.ok(
      instructions.length <= 512,
      'discovery guidance must fit the documented preview',
    );
    assert.match(instructions, /complete_task sets a desired state/);
    assert.match(instructions, /follow supplied sources first/);
    assert.match(instructions, /search_conversations for chats, search_journal for Journal/);

    const { tools } = await client.listTools();
    assert.equal(tools.length, 48);
    assert.ok(!tools.some((tool) => tool.name === 'read_memory'));
    const reads = new Set([
      'get_local_connection_status',
      'get_task',
      'list_tasks',
      'list_task_assignees',
      'get_task_suggestions',
      'list_task_goals',
      'list_goals',
      'get_goal',
      'list_projects',
      'list_milestones',
      'get_milestone_progress',
      'list_comments',
      'list_task_activity',
      'list_task_trash',
      'list_task_occurrences',
      'get_today',
      'get_week',
      'search',
      'get_task_stats',
      'get_unreviewed_tasks',
      'list_notes',
      'read_note',
      'search_notes',
      'note_history',
      'search_journal',
      'read_journal_day',
      'get_command_events',
    ]);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, 'object', tool.name);
      assert.equal(tool.annotations?.openWorldHint, false, tool.name);
      assert.equal(
        tool.annotations?.readOnlyHint,
        reads.has(tool.name),
        tool.name,
      );
    }
    const completion = tools.find((tool) => tool.name === 'complete_task')!;
    assert.equal(completion.annotations?.idempotentHint, true);
    assert.equal(completion.annotations?.destructiveHint, false);
    for (const name of [
      'delete_task',
      'merge_milestones',
      'write_note',
      'edit_note',
      'undo_note',
    ]) {
      const tool = tools.find((tool) => tool.name === name)!;
      assert.equal(tool.annotations?.destructiveHint, true, name);
      assert.equal(tool.annotations?.idempotentHint, false, name);
    }
  },
);

test(
  'missing configuration and invalid task arguments are MCP tool errors',
  hangGuard,
  async (t) => {
    const { client } = await connect(t);
    for (const name of ['list_notes', 'get_task']) {
      const result = await client.callTool({ name, arguments: {} });
      assert.equal(result.isError, true, name);
    }
    // A tool error must leave the connection usable.
    assert.ok((await client.listTools()).tools.length > 0);
  },
);

test(
  'note failures are distinguishable from successful local writes',
  hangGuard,
  async (t) => {
    const { client, root } = await connect(t, { notes: true });
    const created = await client.callTool({
      name: 'write_note',
      arguments: { path: 'test.md', content: 'Original' },
    });
    assert.equal(created.isError, false);

    const duplicate = await client.callTool({
      name: 'write_note',
      arguments: { path: 'test.md', content: 'Replacement' },
    });
    assert.equal(duplicate.isError, true);
    assert.equal(readFileSync(join(root, 'test.md'), 'utf8'), 'Original');

    const edited = await client.callTool({
      name: 'edit_note',
      arguments: {
        path: 'test.md',
        oldString: 'Original',
        newString: 'Edited',
      },
    });
    assert.equal(edited.isError, false);
    assert.equal(readFileSync(join(root, 'test.md'), 'utf8'), 'Edited');

    const missing = await client.callTool({
      name: 'read_note',
      arguments: { path: 'missing.md' },
    });
    assert.equal(missing.isError, true);
  },
);

test(
  'note tools reject a write based on a revision the file no longer has',
  hangGuard,
  async (t) => {
    const { client, root } = await connect(t, { notes: true });
    const path = 'plan.md';
    const file = join(root, path);
    writeFileSync(file, 'walk\n');
    const read = await client.callTool({ name: 'read_note', arguments: { path } });
    const seen = (read.structuredContent as any).revision;
    assert.equal(seen, createHash('sha256').update('walk\n').digest('hex'));

    writeFileSync(file, 'walk\ntyped elsewhere\n');
    const stale = { path, expectedRevision: seen };
    for (const [name, args] of [
      ['write_note', { ...stale, content: 'replaced', mode: 'overwrite' }],
      ['edit_note', { ...stale, oldString: 'walk', newString: 'run' }],
    ] as const) {
      const rejected = await client.callTool({ name, arguments: args });
      assert.equal(rejected.isError, true, name);
      assert.match((rejected.content as any)[0].text, /changed since that revision/);
    }
    assert.equal(readFileSync(file, 'utf8'), 'walk\ntyped elsewhere\n');

    const current = createHash('sha256').update(readFileSync(file)).digest('hex');
    const edited = await client.callTool({
      name: 'edit_note',
      arguments: { path, oldString: 'walk', newString: 'run', expectedRevision: current },
    });
    assert.equal(edited.isError, false);
    assert.equal(
      (edited.structuredContent as any).revision,
      createHash('sha256').update(readFileSync(file)).digest('hex'),
    );
  },
);

test(
  'note tools undo a change without losing later edits',
  hangGuard,
  async (t) => {
    const { client, root } = await connect(t, { notes: true });
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      return {
        isError: result.isError,
        text: (result.content as { text: string }[])[0]!.text,
        data: result.structuredContent as any,
      };
    };
    const path = 'plan.md';
    const file = join(root, path);
    writeFileSync(file, 'walk\nsail\n');

    const edited = await call('edit_note', { path, oldString: 'walk', newString: 'run' });
    assert.equal(edited.isError, false);
    assert.match(edited.text, /^Edited plan\.md\./);
    writeFileSync(file, readFileSync(file, 'utf8') + 'typed later\n');

    const history = await call('note_history', { path });
    assert.ok(history.text.includes(edited.data.change));
    const previous = await call('note_history', { path, change: edited.data.change });
    assert.equal(previous.data.previousContent, 'walk\nsail\n');

    const undone = await call('undo_note', { path, change: edited.data.change });
    assert.equal(undone.isError, false);
    assert.equal(readFileSync(file, 'utf8'), 'walk\nsail\ntyped later\n');
  },
);

test(
  'read_note returns one section or line range with the whole-file revision',
  hangGuard,
  async (t) => {
    const { client, root } = await connect(t, { notes: true });
    const path = 'plan.md';
    const note = '# Plan\n## Today\nwalk\n## Later\nsail\n';
    writeFileSync(join(root, path), note);
    const revision = createHash('sha256').update(note).digest('hex');
    const read = (args: Record<string, unknown>) =>
      client.callTool({ name: 'read_note', arguments: { path, ...args } });

    const section = (await read({ heading: 'Today' })).structuredContent as any;
    assert.equal(section.content, '## Today\nwalk\n');
    assert.deepEqual(section.range, { startLine: 2, endLine: 3, totalLines: 5, heading: 'Today' });
    assert.equal(section.revision, revision);

    const lines = await read({ startLine: 5 });
    assert.equal((lines.structuredContent as any).content, 'sail\n');
    assert.match((lines.content as any)[0].text, /Part of the note only: lines 5-5 of 5/);

    const missing = await read({ heading: 'Tomorrow' });
    assert.equal(missing.isError, true);
    assert.match((missing.content as any)[0].text, /## Later/);
  },
);

test(
  'opt-in memory advertises its scope and surfaces read failures',
  hangGuard,
  async (t) => {
    const { client, root } = await connect(t, { memory: true });
    const { tools } = await client.listTools();
    assert.equal(tools.length, 52);
    for (const name of ['read_memory', 'remember', 'correct_memory', 'forget']) {
      const tool = tools.find((tool) => tool.name === name)!;
      assert.equal(tool.annotations?.openWorldHint, false, name);
      assert.equal(
        tool.annotations?.readOnlyHint,
        name === 'read_memory',
        name,
      );
    }
    const remembered = await client.callTool({
      name: 'remember',
      arguments: { fact: 'Uses Lucidity', key: 'App' },
    });
    assert.equal(remembered.isError, true, 'A vault path alone must not create a second memory authority');
    assert.throws(() => readFileSync(join(root, 'MEMORY.md'), 'utf8'), /ENOENT/);
    const failed = await client.callTool({
      name: 'read_memory',
      arguments: {},
    });
    assert.equal(failed.isError, true);
  },
);

test('journal tools retrieve dated evidence and distinguish API failures from no matches', hangGuard, async (t) => {
  const requests: URL[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    requests.push(url);
    assert.equal(
      req.headers.authorization,
      'Bearer luc_test_key_not_a_real_credential',
    );
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api/journal/storage') {
      res.end(JSON.stringify({ mode: 'server' }));
    } else if (url.pathname === '/api/journal/search') {
      res.end(
        JSON.stringify({
          matches: [
            {
              segmentId: 's1',
              localDate: '2026-07-31',
              timeZone: 'Asia/Kolkata',
              excerpt: 'Today I went to Jaquar.',
            },
          ],
          nextOffset: 2,
        }),
      );
    } else if (url.pathname === '/api/journal/days/2026-07-31') {
      res.end(
        JSON.stringify({
          localDate: '2026-07-31',
          segments: [
            {
              capturedAt: '2026-07-31T05:00:00Z',
              transcript: 'Went to JackWare.',
              correctedTranscript: 'Today I went to Jaquar.',
            },
          ],
        }),
      );
    } else {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: 'Forbidden' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { client } = await connect(t, {
    apiUrl: `http://127.0.0.1:${address.port}`,
  });
  const search = await client.callTool({
    name: 'search_journal',
    arguments: { query: 'Jaquar & steam', limit: 1, offset: 1 },
  });
  assert.ok(!search.isError);
  assert.match(JSON.stringify(search.content), /2026-07-31/);
  const searchRequest = requests.find(
    (url) => url.pathname === '/api/journal/search',
  )!;
  assert.equal(searchRequest.searchParams.get('q'), 'Jaquar & steam');
  assert.equal(searchRequest.searchParams.get('offset'), '1');
  assert.equal(searchRequest.searchParams.get('limit'), '1');
  const day = await client.callTool({
    name: 'read_journal_day',
    arguments: { date: '2026-07-31' },
  });
  assert.ok(!day.isError);
  assert.match(
    JSON.stringify(day.content),
    /2026-07-31.*Today I went to Jaquar/,
  );
  assert.doesNotMatch(JSON.stringify(day.content), /JackWare/);
  const failed = await client.callTool({
    name: 'read_journal_day',
    arguments: { date: '2026-08-01' },
  });
  assert.equal(failed.isError, true);
  assert.match(
    JSON.stringify(failed.content),
    /does not mean there are no entries/,
  );
});

test(
  'comment provider survives MCP transport without mislabelling unknown hosts or human comments',
  hangGuard,
  async (t) => {
    const bodies: Record<string, unknown>[] = [];
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      bodies.push(body);
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({ ...body, id: 'comment', createdAt: new Date().toISOString() }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
      server.close();
    });
    const apiUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    for (const [clientName, expected] of [
      ['codex_mcp_client', 'codex'],
      ['claude-code', 'claude'],
      ['multi-provider-host', undefined],
      ['Conductor', undefined],
    ] as const) {
      await t.test(clientName, hangGuard, async (t) => {
        const { client } = await connect(t, { apiUrl, clientName });
        const post = async (args: Record<string, unknown>) => {
          const result = await client.callTool({
            name: 'create_comment',
            arguments: { task_id: 'task', content: 'Reviewed', ...args },
          });
          assert.ok(!result.isError);
          return bodies.at(-1)!;
        };
        assert.equal((await post({ source: 'claude' })).agentProvider, expected);
        assert.equal(
          (await post({ source: 'claude', agent_provider: 'codex' })).agentProvider,
          'codex',
        );
        const explicit = await post({ agent_provider: 'claude' });
        assert.equal(explicit.source, 'claude');
        assert.equal(explicit.agentProvider, 'claude');
        assert.equal(
          (await post({ source: 'user', agent_provider: 'codex' })).agentProvider,
          undefined,
        );
        assert.equal((await post({})).agentProvider, undefined);
        const context = await post({
          agent_provider: 'codex', agent_model: 'GPT-6 Astra', agent_client: 'Conductor',
        });
        assert.equal(context.agentModel, 'GPT-6 Astra');
        assert.equal(context.agentClient, 'Conductor');
        assert.equal(context.agentProvider, 'codex');
        const human = await post({
          source: 'user', agent_provider: 'claude', agent_model: 'Example model', agent_client: 'Conductor',
        });
        assert.equal(human.agentModel, undefined);
        assert.equal(human.agentClient, undefined);
        const unknown = await post({ agent_client: 'Conductor' });
        assert.equal(unknown.agentModel, undefined);
        assert.equal(unknown.agentProvider, expected);
        assert.equal(unknown.agentClient, 'Conductor');
      });
    }
  },
);

test('task activity exposes pagination and sends agent attribution to the API', hangGuard, async (t) => {
  const requests: { url: URL; actor: unknown; provider: unknown }[] = [];
  const server = createServer((req, res) => {
    requests.push({ url: new URL(req.url!, 'http://test'),
      actor: req.headers['x-lucidity-actor'], provider: req.headers['x-lucidity-agent-provider'] });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ events: [{
      id: 'event', actorName: 'Alex', actorHandle: 'alex', actorKind: 'agent',
      agentProvider: 'codex', agentModel: null, agentClient: null, type: 'updated',
      changes: [{ field: 'description', from: 'Private old body', to: 'Private new body' }],
      createdAt: '2026-09-26T10:00:00Z',
    }], nextCursor: 'older+cursor=' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { client } = await connect(t, {
    apiUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    clientName: 'codex_mcp_client',
  });
  const result = await client.callTool({ name: 'list_task_activity', arguments: {
    task_id: '01900000-0000-7000-8000-000000000001', cursor: 'older+cursor=', limit: 1,
  } });
  assert.ok(!result.isError);
  assert.match(JSON.stringify(result.content), /@alex via codex.*edited description/);
  assert.doesNotMatch(JSON.stringify(result.content), /Private old body/);
  assert.match(JSON.stringify(result.content), /next_cursor: older\+cursor=/);
  assert.equal(requests[0]!.url.searchParams.get('cursor'), 'older+cursor=');
  assert.equal(requests[0]!.url.searchParams.get('limit'), '1');
  assert.equal(requests[0]!.actor, 'agent');
  assert.equal(requests[0]!.provider, 'codex');
});

test('task detail distinguishes a repeating reminder from a one-time override', hangGuard, async (t) => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url?.endsWith('/comments') ? [] : {
      id: 'birthday', title: 'Birthday', priority: 500, status: 'pending',
      dueDate: '2027-09-25T00:00:00Z', recurringFrequency: 'yearly', currentOccurrenceId: 'year-2027',
      recurrenceTimeZone: 'Asia/Kolkata', recurringReminder: { daysBefore: 1, time: '22:00' },
      reminderAt: '2027-09-24T16:30:00Z',
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { client } = await connect(t, { apiUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}` });
  const result = await client.callTool({ name: 'get_task', arguments: { id: 'birthday' } });
  assert.ok(!result.isError);
  assert.match(JSON.stringify(result.content), /repeating reminder: 1 calendar day\(s\) before, 22:00 \(Asia\/Kolkata\)/);
  assert.match(JSON.stringify(result.content), /one-time reminder: 2027-09-24T16:30:00Z/);
  assert.match(JSON.stringify(result.content), /occurrence_id: year-2027/);
});

test('task tools preserve bottom-sheet fields, explicit clears, assignee filters and complete metadata', hangGuard, async (t) => {
  const id = '01900000-0000-7000-8000-0000000000a1';
  const requests: { url: URL; method: string; body: any }[] = [];
  const task = { id, title: 'Release', priority: 500, status: 'pending', assigneeId: id,
    assignee: { id, name: 'Preeti', handle: 'preeti' }, milestoneId: id,
    previousIdentifiers: ['OLD-4'], dueDatePrecision: 'date', dueTimeZone: 'Asia/Kolkata',
    recurrenceAnchor: '2026-10-26', recurrenceVersion: 2, subtaskTotal: 3, subtaskCompleted: 1,
    totalElapsedSeconds: 75, futureMetadata: { retained: true } };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const url = new URL(req.url!, 'http://test');
    requests.push({ url, method: req.method!, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(url.pathname.endsWith('/comments') ? []
      : url.pathname.startsWith('/api/users/by-handle/') ? { id }
      : req.method === 'GET' && url.pathname === '/api/tasks' ? { tasks: [task], total: 1, hasMore: false } : task));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { client } = await connect(t, { apiUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}` });
  const listed = await client.callTool({ name: 'list_tasks', arguments: { assignee_handle: 'preeti', parent_task_id: id, open: true, offset: 2, sort_by: 'updated_desc' } });
  assert.ok(!listed.isError);
  assert.match(JSON.stringify(listed.content), /Preeti.*@preeti/);
  assert.equal(requests.at(-1)!.url.searchParams.get('assignee_handle'), 'preeti');
  assert.equal(requests.at(-1)!.url.searchParams.get('parent_task_id'), id);
  assert.equal(requests.at(-1)!.url.searchParams.get('open'), 'true');
  assert.equal(requests.at(-1)!.url.searchParams.get('offset'), '2');
  const fields = { title: 'New title', description: 'Details', status: 'blocked', priority: 100,
    project_id: id, milestone_id: id, parent_task_id: id, assignee_handle: '@preeti', position: 0,
    due_date: '2026-10-26', recurring_frequency: 'monthly', recurrence_anchor: '2026-10-26',
    recurrence_time_zone: 'Asia/Kolkata', reminder_at: '2026-10-25T10:00:00Z', recurring_reminder: { daysBefore: 1, time: '09:00' } };
  for (const name of ['create_task', 'update_task']) {
    const result = await client.callTool({ name, arguments: { ...(name === 'update_task' ? { id } : {}), ...fields } });
    assert.ok(!result.isError, JSON.stringify(result));
    assert.deepEqual(requests.at(-1)!.body, { title: fields.title, description: fields.description, status: fields.status,
      priority: 100, projectId: id, milestoneId: id, parentTaskId: id, assigneeId: id, position: 0,
      dueDate: fields.due_date, recurringFrequency: 'monthly', recurrenceAnchor: fields.recurrence_anchor,
      recurrenceTimeZone: 'Asia/Kolkata', reminderAt: fields.reminder_at, recurringReminder: fields.recurring_reminder });
  }
  const clear = await client.callTool({ name: 'update_task', arguments: { id, description: null, project_id: null,
    milestone_id: null, parent_task_id: null, assignee_id: null, due_date: null, recurring_frequency: null,
    recurrence_anchor: null, reminder_at: null, recurring_reminder: null } });
  assert.ok(!clear.isError);
  assert.deepEqual(requests.at(-1)!.body, { description: null, projectId: null, milestoneId: null, parentTaskId: null,
    assigneeId: null, dueDate: null, recurringFrequency: null, recurrenceAnchor: null, reminderAt: null, recurringReminder: null });
  const detail = await client.callTool({ name: 'get_task', arguments: { id, include_subtasks: false } });
  assert.ok(!detail.isError);
  const contents = detail.content as { type: string; text: string }[];
  assert.deepEqual(JSON.parse(contents[1]!.text), { task, comments: [] });
  const before = requests.length;
  assert.equal((await client.callTool({ name: 'update_task', arguments: { id, assignee_id: id, assignee_handle: 'preeti' } })).isError, true);
  assert.equal(requests.length, before);
});

test('task hierarchy can be discovered, paginated and edited through the stdio tools', hangGuard, async (t) => {
  const parentId = '01900000-0000-7000-8000-0000000000a1';
  const childId = '01900000-0000-7000-8000-0000000000a2';
  const grandchildId = '01900000-0000-7000-8000-0000000000a3';
  const projectId = '01900000-0000-7000-8000-0000000000b1';
  const parent = { id: parentId, projectId, parentTaskId: null, title: 'Release', taskNumber: 460,
    priority: 300, status: 'in_progress', subtaskTotal: 51, subtaskCompleted: 0 };
  const child = { ...parent, id: childId, parentTaskId: parentId, title: 'Store setup', taskNumber: 525,
    status: 'pending', subtaskTotal: 1, description: 'Read me through get_task' };
  const grandchild = { ...child, id: grandchildId, parentTaskId: childId, title: 'Screenshots', taskNumber: 530, subtaskTotal: 0 };
  const children = [child, ...Array.from({ length: 50 }, (_, i) => ({
    ...grandchild, id: `01900000-0000-7000-8000-${(i + 100).toString(16).padStart(12, '0')}`,
    title: `Sibling ${i}`, parentTaskId: parentId,
  }))];
  const requests: { url: URL; method: string; body: any }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const url = new URL(req.url!, 'http://test');
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    requests.push({ url, method: req.method!, body });
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname.endsWith('/comments')) return res.end('[]');
    if (url.pathname === '/api/tasks' && req.method === 'GET') {
      const rows = url.searchParams.has('task_number') ? [parent]
        : url.searchParams.get('parent_task_id') === parentId ? children
        : url.searchParams.get('parent_task_id') === childId ? [grandchild] : [];
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 50);
      return res.end(JSON.stringify({ tasks: rows.slice(offset, offset + limit), total: rows.length, hasMore: offset + limit < rows.length }));
    }
    if (url.pathname === `/api/tasks/${childId}` && req.method === 'PATCH') {
      Object.assign(child, body);
      return res.end(JSON.stringify(child));
    }
    if (url.pathname === `/api/tasks/${grandchildId}/complete`) {
      grandchild.status = body.state;
      return res.end(JSON.stringify(grandchild));
    }
    const task = url.pathname === `/api/tasks/${parentId}` ? parent
      : url.pathname === `/api/tasks/${childId}` ? child
      : url.pathname === `/api/tasks/${grandchildId}` ? grandchild : undefined;
    if (!task) { res.statusCode = 404; return res.end('{"error":"Task not found"}'); }
    res.end(JSON.stringify(task));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { client } = await connect(t, { apiUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}` });
  const data = (result: Awaited<ReturnType<typeof client.callTool>>) => {
    assert.ok(!result.isError, JSON.stringify(result));
    const content = result.content as { text: string }[];
    const json = JSON.parse(content[1]!.text);
    assert.deepEqual(result.structuredContent, json);
    return json;
  };
  const detail = await client.callTool({ name: 'get_task', arguments: { project_id: projectId, task_number: 460 } });
  const first = data(detail);
  assert.equal(first.subtasks.tasks.length, 50);
  assert.equal(first.subtasks.total, 51);
  assert.equal(first.subtasks.hasMore, true);
  assert.equal(first.subtasks.nextOffset, 50);
  assert.equal(first.subtasks.tasks[0].parentTaskId, parentId);
  assert.equal(first.subtasks.tasks[0].subtaskTotal, 1);
  assert.equal(first.subtasks.tasks[0].description, undefined);
  assert.match(JSON.stringify(detail.content), /offset=50/);
  const last = data(await client.callTool({ name: 'list_tasks', arguments: { parent_task_id: parentId, offset: first.subtasks.nextOffset } }));
  assert.equal(last.tasks.length, 1);
  assert.equal(last.hasMore, false);
  assert.equal(last.nextOffset, null);
  assert.equal(new Set([...first.subtasks.tasks, ...last.tasks].map((row) => row.id)).size, 51);
  const nested = data(await client.callTool({ name: 'get_task', arguments: { id: childId } }));
  assert.equal(nested.task.description, child.description);
  assert.equal(nested.subtasks.tasks[0].id, grandchildId);
  assert.equal(nested.subtasks.tasks[0].parentTaskId, childId);
  const leaf = data(await client.callTool({ name: 'get_task', arguments: { id: grandchildId } }));
  assert.equal(leaf.subtasks, undefined);
  assert.equal(requests.some((r) => r.url.searchParams.get('parent_task_id') === grandchildId), false);
  assert.deepEqual(data(await client.callTool({ name: 'list_tasks', arguments: { parent_task_id: grandchildId } })), {
    tasks: [], total: 0, hasMore: false, nextOffset: null,
  });
  const before = requests.length;
  for (const args of [{ parent_task_id: parentId, root_only: true }, { offset: -1 }, { limit: 0 }, { limit: 201 }]) {
    assert.equal((await client.callTool({ name: 'list_tasks', arguments: args })).isError, true);
  }
  assert.equal(requests.length, before);
  for (const newParent of [null, parentId]) {
    assert.ok(!(await client.callTool({ name: 'update_task', arguments: { id: childId, parent_task_id: newParent } })).isError);
    assert.equal(data(await client.callTool({ name: 'get_task', arguments: { id: childId, include_subtasks: false } })).task.parentTaskId, newParent);
  }
  assert.ok(!(await client.callTool({ name: 'complete_task', arguments: { id: grandchildId } })).isError);
  assert.equal(data(await client.callTool({ name: 'get_task', arguments: { id: grandchildId } })).task.status, 'completed');
  assert.equal(parent.status, 'in_progress');
  assert.equal(child.status, 'pending');
  const beforeMissing = requests.length;
  const missing = await client.callTool({ name: 'get_task', arguments: { id: '01900000-0000-7000-8000-000000000099' } });
  assert.equal(missing.isError, true);
  assert.equal(requests.slice(beforeMissing).some((r) => r.url.searchParams.has('parent_task_id')), false);
});

test('task-sheet action tools preserve reply links, goal revisions, suggestion decisions and partial failures', hangGuard, async (t) => {
  const taskId = '01900000-0000-7000-8000-0000000000a1';
  const otherId = '01900000-0000-7000-8000-0000000000a2';
  const requests: { path: string; method: string; body: any }[] = [];
  const goal = { id: otherId, title: 'Ship', revision: 7 };
  const link = { kind: 'task', id: taskId, state: 'active' };
  let rejectSuggestion = false;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    requests.push({ path: req.url!, method: req.method!, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.url?.endsWith('/analysis') && rejectSuggestion) {
      res.statusCode = 409;
      res.end(JSON.stringify({ error: 'The task or suggestion changed.' }));
    } else if (req.url === '/api/tasks/reorder') res.end(JSON.stringify({ updated: 1 }));
    else if (req.url === '/api/goals') res.end(JSON.stringify({ goals: [
      { goal, links: [link] }, { goal: { id: taskId, title: 'Unrelated private goal' }, links: [] },
    ] }));
    else if (req.url?.endsWith('/comments')) res.end(JSON.stringify({ id: otherId, createdAt: '2026-10-26T00:00:00Z', ...body }));
    else res.end(JSON.stringify({ status: 'ready', ...body }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { client } = await connect(t, { apiUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}` });
  const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  assert.ok(!(await call('list_task_assignees', { task_id: taskId })).isError);
  assert.equal(requests.at(-1)!.path, `/api/tasks/${taskId}/assignees`);
  assert.ok(!(await call('get_task_suggestions', { task_id: taskId })).isError);
  assert.equal(requests.at(-1)!.method, 'GET');
  for (const action of ['apply', 'dismiss', 'undo', 'acknowledge']) {
    assert.ok(!(await call('review_task_suggestions', { task_id: taskId, action })).isError);
    assert.deepEqual(requests.at(-1), { path: `/api/tasks/${taskId}/analysis`, method: 'POST', body: { action } });
  }
  rejectSuggestion = true;
  assert.equal((await call('review_task_suggestions', { task_id: taskId, action: 'apply' })).isError, true);
  const linked = await call('list_task_goals', { task_id: taskId });
  assert.deepEqual(JSON.parse((linked.content as any)[0].text), [{ goal, link }]);
  for (const enabled of [true, false]) {
    assert.ok(!(await call('set_task_goal', { task_id: taskId, goal_id: otherId, revision: 7, linked: enabled })).isError);
    assert.equal(requests.at(-1)!.path, `/api/goals/${otherId}/links`);
    assert.equal(requests.at(-1)!.method, 'PUT');
    assert.equal(requests.at(-1)!.body.revision, 7);
    assert.equal(requests.at(-1)!.body.id, taskId);
    assert.equal(requests.at(-1)!.body.state, enabled ? 'active' : 'rejected');
  }
  assert.ok(!(await call('reorder_tasks', { task_ids: [taskId] })).isError);
  assert.equal((await call('reorder_tasks', { task_ids: [taskId, otherId] })).isError, true);
  const before = requests.length;
  assert.equal((await call('reorder_tasks', { task_ids: [taskId, taskId] })).isError, true);
  assert.equal(requests.length, before);
  assert.ok(!(await call('create_comment', { task_id: taskId, content: 'Reply', reply_to_id: otherId, source: 'claude', agent_client: 'Lucid' })).isError);
  assert.equal(requests.at(-1)!.body.replyToId, otherId);
  assert.equal(requests.at(-1)!.body.source, 'claude');
});


test('coding stdio exposes worktree tools only when enabled and forwards lifecycle IDs without forcing deletion', hangGuard, async t => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-mcp-worktrees-'));
  const bodies: any[] = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
    assert.equal(req.url, '/worktrees');
    assert.equal(req.headers.authorization, 'Bearer local-worktree-token');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ operation: { state: 'waiting' }, workers: [] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); rmSync(root, { recursive: true, force: true }); });
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ apiKey: 'luc_test_key_not_a_real_credential', chatPort: (server.address() as { port: number }).port }));
  writeFileSync(join(root, 'chat-token'), 'local-worktree-token');
  const disabled = await connect(t, { daemonConfig: config });
  assert.ok(!(await disabled.client.listTools()).tools.some(tool => tool.name === 'manage_worktree'));
  const { client } = await connect(t, { daemonConfig: config, worktrees: true });
  assert.ok((await client.listTools()).tools.some(tool => tool.name === 'get_worktrees'));
  assert.ok(!(await client.callTool({ name: 'get_worktrees', arguments: {} })).isError);
  const args = { action: 'delete', repo_id: 'repo', worker_id: '0190bd5e-6c3f-7abc-8def-000000001900', request_id: '0190bd5e-6c3f-7abc-8def-000000001901' };
  const result = await client.callTool({ name: 'manage_worktree', arguments: args });
  assert.ok(!result.isError);
  assert.match(JSON.stringify(result.content), /waiting/);
  const create = { repo_id: 'repo', worker_id: '0190bd5e-6c3f-7abc-8def-000000001902', title: 'Doctor' };
  for (let i = 0; i < 2; i++) assert.ok(!(await client.callTool({ name: 'create_worktree', arguments: create })).isError);
  assert.deepEqual(bodies, [{ action: 'list' }, { action: 'delete', repoId: args.repo_id, workerId: args.worker_id, id: args.request_id },
    ...[0, 1].map(() => ({ action: 'create', repoId: create.repo_id, workerId: create.worker_id, title: create.title }))]);
  assert.ok((await client.callTool({ name: 'create_worktree', arguments: { ...create, worker_id: 'not-an-id' } })).isError);
  assert.ok(!(await client.callTool({ name: 'get_worktrees', arguments: {
    path: '/tmp/checkout', worker_id: create.worker_id, repo_id: 'repo', archived: true, offset: 40 } })).isError);
  assert.deepEqual(bodies.at(-1), { action: 'list', path: '/tmp/checkout', workerId: create.worker_id, repoId: 'repo', archived: true, offset: 40 });
  assert.ok(!(await client.listTools()).tools.some(tool => tool.name === 'suggest_worktree_title'));
  const scoped = await connect(t, { daemonConfig: config, worktrees: true, titleTools: true, turn: { title: args.request_id } });
  assert.ok(!(await scoped.client.callTool({ name: 'suggest_worktree_title', arguments: { title: 'Repair billing checks' } })).isError);
  assert.deepEqual(bodies.at(-1), { action: 'suggest-title', requestId: args.request_id, title: 'Repair billing checks' });
  assert.ok((await scoped.client.callTool({ name: 'suggest_worktree_title', arguments: { title: 'Two\nlines' } })).isError);
  assert.ok(!(await client.listTools()).tools.some(tool => tool.name === 'update_summary'));
  const summary = await connect(t, { daemonConfig: config, worktrees: true, summaryTools: true, turn: { summary: args.request_id } });
  assert.ok(!(await summary.client.callTool({ name: 'get_summary_context', arguments: { offset: 20 } })).isError);
  assert.deepEqual(bodies.at(-1), { action: 'summary-context', offset: 20, requestId: args.request_id });
  const update = { title: 'Delivery', summary: 'You are fixing delivery.', topics: [{ id: null, mergedFrom: [],
    title: 'Delivery', summary: 'You chose receipts.', sources: ['s0'], decisions: [] }] };
  assert.ok(!(await summary.client.callTool({ name: 'update_summary', arguments: { revision: 'a'.repeat(64), update } })).isError);
  assert.deepEqual(bodies.at(-1), { action: 'update-summary', revision: 'a'.repeat(64), update, requestId: args.request_id });
  assert.ok((await summary.client.callTool({ name: 'update_summary', arguments: { revision: 'invalid', update } })).isError);
  assert.ok(!(await client.listTools()).tools.some(tool => tool.name === 'update_worktree_plan'));
  assert.ok(!(await summary.client.callTool({ name: 'get_worktree_plan', arguments: {} })).isError);
  assert.deepEqual(bodies.at(-1), { action: 'plan-context', requestId: args.request_id });
  const planUpdate = { mutationId: args.request_id, revision: 0, title: 'Check delivery', request: 'Keep a checklist', upsert: [{ id: 'one', text: 'Verify delivery' }] };
  assert.ok(!(await summary.client.callTool({ name: 'update_worktree_plan', arguments: { update: planUpdate } })).isError);
  assert.deepEqual(bodies.at(-1), { action: 'update-plan', update: planUpdate, requestId: args.request_id });

  // The same server process serves the next turn: it rereads the published id on every call.
  const next = '0190bd5e-6c3f-7abc-8def-000000001903';
  scoped.publishTurn({ title: next });
  assert.ok(!(await scoped.client.callTool({ name: 'suggest_worktree_title', arguments: { title: 'Repair billing checks' } })).isError);
  assert.deepEqual(bodies.at(-1), { action: 'suggest-title', requestId: next, title: 'Repair billing checks' });
  summary.publishTurn({ summary: next });
  assert.ok(!(await summary.client.callTool({ name: 'get_worktree_plan', arguments: {} })).isError);
  assert.deepEqual(bodies.at(-1), { action: 'plan-context', requestId: next });

  // Between turns, or on a turn that owns no ids, nothing reaches the daemon.
  const sent = bodies.length;
  scoped.publishTurn({});
  summary.publishTurn({ title: next });
  const refused = [
    await scoped.client.callTool({ name: 'suggest_worktree_title', arguments: { title: 'Late title' } }),
    await summary.client.callTool({ name: 'get_summary_context', arguments: {} }),
    await summary.client.callTool({ name: 'get_worktree_plan', arguments: {} }),
  ];
  assert.deepEqual(refused.map(result => result.isError), [true, true, true]);
  assert.equal(bodies.length, sent);



});

test('read_note exposes a citation for the returned revision over stdio and keeps legacy text', hangGuard, async t => {
  const root = mkdtempSync(join(tmpdir(), 'note-citation-stdio-'));
  const path = 'Choice.md', content = '# Choice\nKeep the original.\n' + 'Long note. '.repeat(1500);
  const revision = createHash('sha256').update(content).digest('hex');
  const id = `live:${encodeURIComponent(JSON.stringify({ kind: 'note', entityId: path }))}`;
  const href = `lucidity://recall/source?${new URLSearchParams({ id, revision, computer: 'computer', owner: 'owner' })}`;
  let mode = 'available', calls = 0, vaultPath = '';
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString()); calls++;
    assert.deepEqual(body, { action: 'note-source', path, revision, vaultPath });
    res.setHeader('Content-Type', 'application/json');
    if (mode === 'offline') { res.statusCode = 503; res.end(JSON.stringify({ error: 'Recall unavailable.' })); return; }
    res.end(JSON.stringify(['changed', 'unavailable'].includes(mode)
      ? { status: mode, message: `Source ${mode}.` }
      : { status: 'available', document: { id, revision, href, kind: 'note', authority: 'original', text: mode === 'mismatch' ? 'Other content' : content } }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(root, { recursive: true, force: true }); });
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ apiKey: 'luc_test_key_not_a_real_credential', apiUrl: 'http://127.0.0.1:1', chatPort: (server.address() as any).port }));
  writeFileSync(join(root, 'chat-token'), 'local-token');
  const connected = await connect(t, { notes: true, recallConfig: config });
  vaultPath = connected.root;
  writeFileSync(join(vaultPath, path), content);
  const read = () => connected.client.callTool({ name: 'read_note', arguments: { path } });
  const result = await read();
  assert.equal(result.isError, false);
  const payload = result.structuredContent as any;
  const description = (await connected.client.listTools()).tools.find(tool => tool.name === 'read_note')!.description!;
  const shown = emitAsAdvertised(description, result);
  assert.deepEqual(shown, { isError: false, data: payload });
  assert.equal(JSON.stringify(shown).split('Keep the original.').length - 1, 1);
  assert.equal(payload.path, path);
  assert.equal(payload.content, content);
  assert.ok(payload.mtime);
  assert.deepEqual(payload.source, { status: 'available', id, revision, href, kind: 'note', authority: 'original' });
  const fallback = (result.content as any)[0].text as string;
  assert.ok(fallback.startsWith(`# Choice\n(${path}, modified `));
  assert.ok(fallback.includes(content));
  assert.ok(fallback.includes(`[Source](${href})`));
  for (const failure of ['changed', 'unavailable', 'mismatch', 'offline']) {
    mode = failure;
    const response = await read();
    const data = response.structuredContent as any;
    assert.equal(response.isError, false, 'a successful local note read remains compatible');
    assert.equal(data.content, content);
    assert.equal(data.source.status, failure === 'mismatch' ? 'changed' : failure === 'offline' ? 'unavailable' : failure);
    assert.equal(data.source.href, undefined);
    assert.deepEqual(emitAsAdvertised(description, response), { isError: false, data });
    assert.ok(!(response.content as any)[0].text.includes(href));
  }
  mode = 'available';
  const part = await connected.client.callTool({ name: 'read_note', arguments: { path, startLine: 2, endLine: 2 } });
  const partData = part.structuredContent as any;
  assert.equal(partData.content, 'Keep the original.\n');
  assert.equal(partData.revision, revision);
  assert.deepEqual(partData.source, payload.source, 'a partial read cites the whole file');
  assert.ok((part.content as any)[0].text.includes(`[Source](${href})`));

  const before = calls;
  const rejected = await connected.client.callTool({ name: 'read_note', arguments: { path: '../outside.md' } });
  assert.equal(rejected.isError, true);
  assert.equal(calls, before, 'invalid local paths never request citation metadata');
  const standalone = await connect(t, { notes: true });
  writeFileSync(join(standalone.root, path), content);
  const local = await standalone.client.callTool({ name: 'read_note', arguments: { path } });
  assert.equal((local.structuredContent as any).source.status, 'unavailable');
  assert.equal((local.structuredContent as any).content, content);
  assert.equal(calls, before);
});


test('only an active Code turn can schedule a task using its repository and worktree', hangGuard, async t => {
  const workerId = '01900000-0000-7000-8000-000000000001';
  const taskId = '01900000-0000-7000-8000-000000000002';
  const runId = '01900000-0000-7000-8000-000000000003';
  const repoId = 'opencore/lucidity';
  const computerId = 'mac-mini';
  const runAt = '2027-01-05T13:30:00.000Z';
  const requests: Array<{ path?: string; body: any }> = [];
  const api = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.push({ path: req.url, body: JSON.parse(Buffer.concat(chunks).toString()) });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      id: taskId, title: 'Check the renderer', taskNumber: 615,
      ...(req.url === '/api/tasks/scheduled-agent' ? { agentRun: {
        id: runId, taskId, repoId, computerId, workerId, runAt, status: 'scheduled', newWorktree: false,
      } } : {}),
    }));
  });
  await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
  t.after(() => api.close());
  const address = api.address();
  assert.ok(address && typeof address !== 'string');
  const { client, publishTurn } = await connect(t, {
    apiUrl: `http://127.0.0.1:${address.port}`, taskRunContext: { repoId, computerId, workerId },
  });
  const create = (extra: object) => client.callTool({ name: 'create_task', arguments: { title: 'Check the renderer', ...extra } });
  const scheduled = { agent_run: { run_at: runAt } };
  assert.equal((await create(scheduled)).isError, true);
  assert.equal(requests.length, 0);

  publishTurn({ taskSchedule: 'active-turn' });
  assert.ok(!(await create({ reminder_at: runAt })).isError);
  assert.equal(requests[0]?.path, '/api/tasks');
  assert.equal(requests[0]?.body.agentRun, undefined);
  assert.ok(!(await create(scheduled)).isError);
  assert.equal(requests[1]?.path, '/api/tasks/scheduled-agent');
  assert.deepEqual(requests[1]?.body.agentRun.schedule, { runAt, repoId, computerId, workerId });

  publishTurn({});
  assert.equal((await create(scheduled)).isError, true);
  assert.equal(requests.length, 2);
});
