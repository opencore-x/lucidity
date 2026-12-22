import { WorkspaceOverviews } from '../coding/workspaceOverview.js';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { AgentExecutor } from '@lucidity/runtime';
import type { DaemonConfig } from '../config.js';
import { LaneQueue } from '../queue.js';
import { WorkAdmission } from '../updates/admission.js';
import { createChatServer } from './server.js';
import { createHash } from 'node:crypto';
import { RuntimeStore } from '../runtimeStore.js';
import { ConversationRecall } from '../recall/conversations.js';
import { publishLocalEditor } from '../editor/localEndpoint.js';

test('local editor discovery and reads require the token, paired identity and read-only operations', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-local-editor-'));
  let calls = 0;
  const server = createChatServer({ token: 'private-token', config: { vaultPath: directory } as DaemonConfig,
    executor: { name: 'unused', run: async () => { throw new Error('No inference'); } },
    editor: { computerId: 'paired', read: async command => { calls++; return { action: command.operation.action }; } },
  });
  publishLocalEditor(server, directory, 'paired');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(directory, { recursive: true, force: true }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const file = join(directory, 'editor-endpoint.json');
  const endpoint = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(endpoint.computerId, 'paired');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  const url = `http://127.0.0.1:${endpoint.port}/editor/read`;
  const send = (operation: unknown, headers: Record<string, string> = {}) => fetch(url, { method: 'POST',
    headers: { Authorization: 'Bearer private-token', 'X-Lucidity-Computer': 'paired', ...headers },
    body: JSON.stringify({ repoId: 'repo', checkout: true, operation }),
  });
  const read = { action: 'read', path: 'file.txt' };
  assert.equal((await send(read, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await send(read, { 'X-Lucidity-Computer': 'other' })).status, 403);
  assert.equal((await send(read, { Origin: 'https://untrusted.invalid' })).status, 403);
  assert.equal((await send({ action: 'push' })).status, 403);
  assert.equal((await send({ action: 'read' })).status, 400);
  assert.equal(calls, 0);
  assert.deepEqual(await (await send(read)).json(), { computerId: 'paired', result: { action: 'read' } });
  assert.equal(calls, 1);
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  assert.equal(existsSync(file), false, 'stopped servers remove discovery');
});

test('local repository grants require the token, host identity and native origin', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-repository-endpoint-'));
  let grants = 0;
  const admission = new WorkAdmission(); admission.resume();
  const server = createChatServer({ token: 'private', config: { vaultPath: directory } as DaemonConfig, admission,
    executor: { name: 'unused', run: async () => { throw Error('No inference'); } },
    editor: { computerId: 'local', read: async () => ({}), addRepositories: input => { grants++; return input; },
      scanRepositoryFolders: input => { grants++; return input; } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); rmSync(directory, { recursive: true, force: true }); });
  const send = (headers = {}, route = 'repositories') => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/editor/${route}`, {
    method: 'POST', headers: { Authorization: 'Bearer private', 'X-Lucidity-Computer': 'local', ...headers }, body: JSON.stringify({ paths: ['/selected/repo'] }) });
  assert.equal((await send({ Authorization: 'Bearer bad' })).status, 401);
  assert.equal((await send({ 'X-Lucidity-Computer': 'remote' })).status, 403);
  assert.equal((await send({ Origin: 'https://untrusted.invalid' })).status, 403);
  assert.equal(grants, 0);
  assert.equal((await send()).status, 200); assert.equal(grants, 1);
  assert.equal((await send({ 'X-Lucidity-Computer': 'remote' }, 'repository-scan')).status, 403);
  assert.equal((await send({ Origin: 'https://untrusted.invalid' }, 'repository-scan')).status, 403);
  assert.equal((await send({}, 'repository-scan')).status, 200); assert.equal(grants, 2);
  await admission.pause(); assert.equal((await send({}, 'repository-scan')).status, 400); assert.equal(grants, 2);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

test('agent HTTP requires local token and current account, preserves admission and suppresses stale responses', async t => {
  const root = mkdtempSync(join(tmpdir(), 'agents-http-'));
  const config = { vaultPath: root, apiUrl: 'https://fixture.invalid', apiKey: 'key' } as DaemonConfig;
  const admission = new WorkAdmission(); admission.resume();
  let calls = 0, changeAccount = false;
  const server = createChatServer({ config, token: 'token', admission,
    executor: { name: 'unused', run: async () => { throw new Error('No inference'); } },
    agents: { command: async input => { calls++; if (changeAccount) config.apiKey = 'new'; return { input, status: 'queued' }; } },
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); rmSync(root, { recursive: true, force: true }); });
  const owner = createHash('sha256').update(`${config.apiUrl}\n${config.apiKey}`).digest('hex');
  const send = (headers = {}) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/agents`, {
    method: 'POST', headers: { Authorization: 'Bearer token', 'X-Lucidity-Account': owner, ...headers },
    body: JSON.stringify({ action: 'send', message: 'Review' }),
  });
  assert.equal((await send({ Authorization: 'Bearer bad' })).status, 401);
  assert.equal((await send({ 'X-Lucidity-Account': 'other' })).status, 403);
  assert.equal((await send({ Origin: 'https://other.invalid' })).status, 403);
  assert.equal(calls, 0);
  const response = await send(); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.json() as any).status, 'queued'); assert.equal(calls, 1);
  await admission.pause(); assert.equal((await send()).status, 400); assert.equal(calls, 1);
  admission.resume(); changeAccount = true;
  const changed = await send(); assert.equal(changed.status, 400);
  assert.match(await changed.text(), /account changed/);
});

test('recall HTTP authenticates account and token and bounds exact source reads', async t => {
  const root = mkdtempSync(join(tmpdir(), 'recall-http-'));
  const store = new RuntimeStore(join(root, 'runtime.sqlite'));
  const config = { vaultPath: root, apiUrl: 'https://fixture.invalid', apiKey: 'fixture-key' } as DaemonConfig;
  let docs = [{ id: 'source', revision: 'one', title: 'Choice', text: 'silverfish '.repeat(2000), kind: 'message' as const,
    authority: 'original' as const, location: {} }];
  const recall = new ConversationRecall(store, { recallScope: () => JSON.stringify(docs.map(d => d.revision)), recallDocuments: () => docs },
    () => ({ apiUrl: config.apiUrl, apiKey: config.apiKey }));
  const server = createChatServer({ config, token: 'token', recall, executor: { name: 'unused', run: async () => { throw new Error('No inference'); } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections(); await new Promise<void>(r => server.close(() => r()));
    store.close(); rmSync(root, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/recall`;
  const account = createHash('sha256').update(`${config.apiUrl}\n${config.apiKey}`).digest('hex');
  const send = (body: unknown, token = 'token', owner = account) => fetch(url, { method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Lucidity-Account': owner }, body: JSON.stringify(body) });
  const search = { action: 'search', query: { query: 'silverfish' } };
  assert.equal((await send(search, 'bad')).status, 401);
  assert.equal((await send(search, 'token', 'other')).status, 403);
  assert.equal((await (await send(search)).json() as any).hits.length, 1);
  const read = { action: 'read', id: 'source', revision: 'one' };
  const page = await (await send(read)).json() as any;
  assert.equal(page.document.text.length, 12000); assert.equal(page.nextOffset, 12000);
  const end = await (await send({ ...read, offset: page.nextOffset })).json() as any;
  assert.equal(page.document.text + end.document.text, docs[0]!.text);
  assert.equal(end.nextOffset, undefined);
  docs = [{ ...docs[0]!, revision: 'two', text: 'corrected' }];
  assert.equal((await (await send(read)).json() as any).status, 'changed');
  docs = [];
  assert.equal((await (await send(read)).json() as any).status, 'unavailable');
  assert.equal((await send({ action: 'delete' })).status, 400);
});

async function fixture(t: TestContext, runStream: AgentExecutor['runStream']) {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-chat-drain-'));
  const admission = new WorkAdmission(), queue = new LaneQueue();
  const server = createChatServer({
    admission, queue, token: 'test-token',
    config: { vaultPath: directory } as DaemonConfig,
    executor: { name: 'fixture', run: async () => { throw new Error('Unexpected inference'); }, runStream },
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/chat`;
  return { admission, queue, send: () => fetch(url, {
    method: 'POST', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'continue', sessionId: 'fixture-session' }),
  }) };
}

test('local chat rejects new requests while an update drains an active stream', async (t) => {
  const started = deferred(), finish = deferred();
  let calls = 0;
  const f = await fixture(t, async function* () {
    calls++; started.resolve(); await finish.promise;
    yield { type: 'done', text: 'finished' };
  });
  assert.equal((await f.send()).status, 503);
  f.admission.resume();
  const response = await f.send();
  await started.promise;
  let drained = false;
  const drain = f.admission.pause().then(() => { drained = true; });
  assert.equal((await f.send()).status, 503);
  assert.equal(drained, false);
  finish.resolve();
  assert.match(await response.text(), /"type":"done"/);
  await drain;
  assert.equal(calls, 1);
});

test('local chat waiting for its lane does not start after an update pause', async (t) => {
  let calls = 0;
  const f = await fixture(t, async function* () { calls++; yield { type: 'done', text: 'unexpected' }; });
  f.admission.resume();
  const finish = deferred();
  const occupied = f.queue.run('fixture-session', () => finish.promise);
  const response = await f.send();
  await f.admission.pause();
  finish.resolve();
  await occupied;
  assert.match(await response.text(), /new work is paused/);
  assert.equal(calls, 0);
});

test('worktree gateway authenticates, validates, and durably acknowledges without waiting for execution', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-worktree-gateway-'));
  mkdirSync(join(directory, '.git'));
  const { RuntimeStore } = await import('../runtimeStore.js');
  const { WorkspaceRegistry } = await import('../coding/workspaceRegistry.js');
  const { uuidv7 } = await import('uuidv7');
  const store = new RuntimeStore(join(directory, 'runtime.sqlite'));
  const workerId = uuidv7();
  store.set('workers', workerId, { workerId, repoId: 'repo', title: 'Fixture', brief: '', workspaceId: workerId,
    conversationId: JSON.stringify(['code', 'repo', workerId]), state: 'ready', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  const workspaces = new WorkspaceRegistry(store, () => [{ id: 'repo', path: directory }], undefined, new WorkspaceOverviews(store));
  const admission = new WorkAdmission(); admission.resume();
  const server = createChatServer({ admission, workspaces, token: 'test-token',
    config: { vaultPath: directory } as DaemonConfig,
    executor: { name: 'fixture', run: async () => { throw new Error('Unexpected inference'); } },
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    store.close(); rmSync(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/worktrees`;
  const send = (body: unknown, token = 'test-token') => fetch(url, { method: 'POST',
    headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  assert.equal((await send({ action: 'list' }, 'wrong-token')).status, 401);
  assert.equal((await send({ action: 'delete', workerId })).status, 400);
  const titleRequest = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, repoId: 'repo', workerId, prompt: 'Fix delivery', stream: true };
  store.accept(titleRequest);
  const suggestion = { action: 'suggest-title', requestId: titleRequest.id, title: 'Fix message delivery' };
  assert.equal((await send(suggestion, 'wrong-token')).status, 401);
  assert.equal((await send({ ...suggestion, title: 'Worktree 1' })).status, 400);
  assert.equal((await send({ ...suggestion, workerId })).status, 400, 'the caller cannot select another target');
  assert.deepEqual(await (await send(suggestion)).json(), { saved: true });
  assert.equal(workspaces.list()[0]?.title, 'Fixture', 'metadata does not rename an active turn');
  const summaryContext = { action: 'summary-context', requestId: titleRequest.id };
  assert.equal((await send(summaryContext, 'wrong-token')).status, 401);
  assert.equal((await send({ ...summaryContext, workerId })).status, 400);
  const context = await (await send(summaryContext)).json() as { revision: string };
  assert.match(context.revision, /^[a-f0-9]{64}$/);
  const summaryUpdate = { action: 'update-summary', requestId: titleRequest.id, revision: context.revision,
    update: { title: 'Delivery', summary: 'You are improving delivery.', topics: [
      { id: null, mergedFrom: [], title: 'Delivery', summary: 'You requested a fix.', sources: ['s0'], decisions: [] }] } };
  assert.equal((await send({ ...summaryUpdate, revision: 'b'.repeat(64) })).status, 400);
  assert.deepEqual(await (await send(summaryUpdate)).json(), { accepted: true, published: false });
  store.append(titleRequest.id, { type: 'done', text: 'Fixed.' });
  assert.equal((await send(suggestion)).status, 400, 'completed turns cannot submit late suggestions');
  assert.equal((await send(summaryUpdate)).status, 400);
  workspaces.refreshOverview(titleRequest);
  assert.equal(workspaces.overview({ repoId: 'repo', workerId }).overviewState?.overview?.title, 'Delivery');

  const request = { action: 'archive', id: uuidv7(), repoId: 'repo', workerId };
  const response = await send(request);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).operation.state, 'waiting');
  assert.equal(workspaces.list()[0]?.state, 'ready');
  assert.equal((await (await send({ action: 'list' })).json()).operations[0].id, request.id);
  const found = await (await send({ action: 'list', workerId })).json() as { nextWorkerId: string; workers: object[] };
  assert.deepEqual(found.workers.map(worker => Object.keys(worker).includes('brief')), [false]);
  assert.ok(found.nextWorkerId);
  assert.deepEqual((await (await send({ action: 'list', archived: true })).json()).workers, []);
  assert.equal((await send({ action: 'list', offset: -1 })).status, 400);
  await admission.pause();
  assert.equal((await send({ ...request, id: uuidv7() })).status, 400);
});

test('worktree creation returns a receipt while admission tracks the outstanding creation', async t => {
  const { WorkspaceRegistry } = await import('../coding/workspaceRegistry.js');
  const { uuidv7 } = await import('uuidv7');
  const directory = mkdtempSync(join(tmpdir(), 'worktree-create-http-'));
  mkdirSync(join(directory, '.git'));
  const store = new RuntimeStore(join(directory, 'runtime.sqlite'));
  const workspaces = new WorkspaceRegistry(store, () => [{ id: 'repo', path: directory }]);
  const admission = new WorkAdmission(); admission.resume();
  let finish!: () => void, calls = 0;
  workspaces.create = async () => { calls++; await new Promise<void>(resolve => { finish = resolve; }); return {} as any; };
  const server = createChatServer({ workspaces, admission, config: { vaultPath: directory } as DaemonConfig, token: 'test-token',
    executor: { name: 'fixture', run: async () => { throw new Error('Unexpected inference'); } } });
  t.after(async () => {
    finish?.(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    store.close(); rmSync(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/worktrees`;
  const request = { action: 'create', repoId: 'repo', workerId: uuidv7() };
  const send = () => fetch(url, { method: 'POST', headers: { Authorization: 'Bearer test-token' }, body: JSON.stringify(request) });
  assert.equal((await (await send()).json()).creation.state, 'creating');
  assert.equal((await (await send()).json()).creation.state, 'creating');
  assert.equal(calls, 1);
  assert.equal(admission.activeCount, 1);
  let drained = false;
  const drain = admission.pause().then(() => { drained = true; });
  assert.equal(drained, false);
  assert.equal((await send()).status, 400);
  finish(); await drain;
  assert.equal(workspaces.creations()[0]?.state, 'ready');
});

test('agent waits release disconnected clients and do not hold update admission open', { timeout: 5000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'agent-await-http-'));
  const config = { vaultPath: root, apiUrl: 'https://fixture.invalid', apiKey: 'fixture' } as DaemonConfig;
  const admission = new WorkAdmission(); admission.resume();
  let started!: () => void, abandoned!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const disconnected = new Promise<void>(resolve => { abandoned = resolve; });
  const server = createChatServer({ config, token: 'token', admission,
    executor: { name: 'unused', run: async () => { throw new Error('No inference'); } },
    agents: { command: async (input, signal) => {
      if ((input as any).action === 'await') {
        started();
        await new Promise<void>(resolve => signal!.addEventListener('abort', () => { abandoned(); resolve(); }, { once: true }));
        signal!.throwIfAborted();
      }
      return { status: 'done', reply: 'Saved reply' };
    } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); rmSync(root, { recursive: true, force: true }); });
  const owner = createHash('sha256').update(`${config.apiUrl}\n${config.apiKey}`).digest('hex');
  const controller = new AbortController();
  const request = (action: string, signal?: AbortSignal) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/agents`, {
    method: 'POST', headers: { Authorization: 'Bearer token', 'X-Lucidity-Account': owner },
    body: JSON.stringify({ action }), signal,
  });
  const waiting = request('await', controller.signal);
  const cancelled = assert.rejects(waiting, /abort/i);
  await entered;
  await admission.pause();
  controller.abort(); await cancelled; await disconnected;
  const saved = await request('read');
  assert.equal(saved.status, 200); assert.equal((await saved.json() as any).reply, 'Saved reply');
});

test('development maintenance authenticates, rejects browser origins and is absent on managed runtimes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-local-maintenance-')); let calls = 0;
  const deps = { token: 'private-token', config: { vaultPath: directory } as DaemonConfig,
    executor: { name: 'unused', run: async () => { throw new Error('No inference'); } },
    developmentMaintenance: undefined as { command(input: unknown): unknown } | undefined };
  const server = createChatServer(deps);
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); rmSync(directory, { recursive: true, force: true }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = (headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/maintenance`,
    { method: 'POST', headers: { Authorization: 'Bearer private-token', ...headers }, body: '{}' });
  assert.equal((await send()).status, 404);
  deps.developmentMaintenance = { command: () => { calls++; return { protocol: 1 }; } };
  assert.equal((await send({ Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await send({ Origin: 'https://untrusted.invalid' })).status, 403);
  assert.equal(calls, 0); assert.equal((await send()).status, 200); assert.equal(calls, 1);
});

test('memory source binding comes from scoped transport, not model-supplied command fields', async t => {
  const root = mkdtempSync(join(tmpdir(), 'memory-http-'));
  const config = { vaultPath: root, apiUrl: 'https://fixture.invalid', apiKey: 'fixture' } as DaemonConfig;
  const calls: Array<string | undefined> = [];
  const server = createChatServer({ config, token: 'token',
    executor: { name: 'unused', run: async () => { throw new Error('No inference'); } },
    recall: { search: () => ({ hits: [], coverage: [] }), read: () => ({ status: 'unavailable', message: 'No source' }),
      memory: async (_input, turn) => { calls.push(turn); return { memories: [] }; } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); rmSync(root, { recursive: true, force: true }); });
  const account = createHash('sha256').update(`${config.apiUrl}\n${config.apiKey}`).digest('hex');
  for (const bound of [false, true]) {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/recall`, { method: 'POST',
      headers: { Authorization: 'Bearer token', 'X-Lucidity-Account': account,
        ...(bound ? { 'X-Lucidity-Memory-Turn': 'trusted-turn' } : {}) },
      body: JSON.stringify({ action: 'memory', requestId: 'guessed-turn', command: { action: 'list', requestId: 'guessed-turn' } }) });
    assert.equal(response.status, 200);
  }
  assert.deepEqual(calls, [undefined, 'trusted-turn']);
});

test('attachment routes upload, read and import over loopback for the paired computer only', async t => {
  const { AttachmentStore } = await import('../attachments/store.js');
  const { AttachmentSessions } = await import('../attachments/sessions.js');
  const { FILE_UPLOAD_MAX_CHUNK_BYTES } = await import('@lucidity/shared');
  const { uuidv7 } = await import('uuidv7');
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-local-attachments-'));
  const checkout = join(directory, 'checkout'); mkdirSync(checkout);
  const store = new AttachmentStore(join(directory, 'store'), { previews: false });
  const retained = new Set<string>();
  const sessions = new AttachmentSessions();
  const server = createChatServer({ token: 'private-token', config: { vaultPath: directory } as DaemonConfig,
    executor: { name: 'unused', run: async () => { throw new Error('No inference'); } },
    attachments: { store, computerId: 'paired', roots: [checkout], retained: id => retained.has(id), account: 'a'.repeat(64), sessions },
  });
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(directory, { recursive: true, force: true }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const post = (route: string, body: unknown, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}${route}`, { method: 'POST',
    headers: { Authorization: 'Bearer private-token', 'X-Lucidity-Computer': 'paired', 'X-Lucidity-Account': 'a'.repeat(64), 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const bytes = Buffer.alloc(FILE_UPLOAD_MAX_CHUNK_BYTES + 10, 7);
  const meta = { fileId: uuidv7(), name: 'Big.bin', mediaType: 'application/octet-stream', size: bytes.length, md5: createHash('md5').update(bytes).digest('hex') };
  assert.equal((await post('/attachments/upload', { action: 'start', ...meta }, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await post('/attachments/upload', { action: 'start', ...meta }, { 'X-Lucidity-Computer': 'other' })).status, 403);
  assert.equal((await post('/attachments/upload', { action: 'start', ...meta }, { Origin: 'https://untrusted.invalid' })).status, 403);
  assert.equal((await post('/attachments/upload', { action: 'start', ...meta }, { 'X-Lucidity-Account': 'b'.repeat(64) })).status, 403, 'another account cannot use this store');
  const bare = (headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}/attachments/upload`, { method: 'POST',
    headers: { Authorization: 'Bearer private-token', 'X-Lucidity-Computer': 'paired', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ action: 'start', ...meta }) });
  assert.equal((await bare()).status, 403, 'the token file alone proves local access, not the account');
  assert.equal((await bare({ 'X-Lucidity-Attachment-Session': 'f'.repeat(64) })).status, 403);
  assert.equal((await bare({ 'X-Lucidity-Attachment-Session': sessions.mint().token })).status, 200, 'a relay-minted session proves the account');
  const first = await (await post('/attachments/upload', { action: 'start', ...meta })).json() as any;
  assert.equal(first.chunkBytes, FILE_UPLOAD_MAX_CHUNK_BYTES);
  const big = await post('/attachments/upload', { action: 'chunk', fileId: meta.fileId, offset: 0, base64: bytes.subarray(0, FILE_UPLOAD_MAX_CHUNK_BYTES).toString('base64') });
  assert.equal(big.status, 200, 'a full-size chunk fits the route body limit');
  await post('/attachments/upload', { action: 'chunk', fileId: meta.fileId, offset: FILE_UPLOAD_MAX_CHUNK_BYTES, base64: bytes.subarray(FILE_UPLOAD_MAX_CHUNK_BYTES).toString('base64') });
  const done = await (await post('/attachments/upload', { action: 'finish', fileId: meta.fileId })).json() as any;
  assert.equal(done.ready, true);
  assert.equal(done.attachment.sha256, createHash('sha256').update(bytes).digest('hex'));
  const request = uuidv7();
  const unbound = await post('/attachments/read', { attachmentId: meta.fileId, requestId: request, offset: 0, length: 4 });
  assert.equal(unbound.status, 400);
  await store.bind([meta.fileId], request); retained.add(request);
  const slice = await (await post('/attachments/read', { attachmentId: meta.fileId, requestId: request, offset: FILE_UPLOAD_MAX_CHUNK_BYTES, length: 64 })).json() as any;
  assert.equal(Buffer.from(slice.base64, 'base64').equals(bytes.subarray(FILE_UPLOAD_MAX_CHUNK_BYTES)), true);
  assert.equal(slice.eof, true);
  writeFileSync(join(checkout, 'out.txt'), 'generated output');
  writeFileSync(join(directory, 'secret.txt'), 'outside');
  assert.equal((await post('/attachments/import', { path: join(directory, 'secret.txt') })).status, 400);
  const imported = await (await post('/attachments/import', { path: join(checkout, 'out.txt'), caption: 'Build log' })).json() as any;
  assert.deepEqual([imported.attachment.name, imported.attachment.mediaType, imported.attachment.origin, imported.attachment.caption], ['out.txt', 'text/plain', 'generated', 'Build log']);
  assert.equal(imported.attachment.source, undefined, 'import receipts never carry private paths');
  assert.equal(readFileSync(join(checkout, 'out.txt'), 'utf8'), 'generated output', 'the source is copied, never moved');
  const scope = { requestId: request, attachmentId: imported.attachment.id };
  const source = (value = scope, headers: Record<string, string> = {}) =>
    post('/attachments/source', value, { 'X-Lucidity-Attachment-Session': sessions.mint().token, ...headers });
  assert.equal((await post('/attachments/source', scope)).status, 403, 'the import credential does not authorize path disclosure');
  assert.equal((await source()).status, 400, 'unbound attachments expose no paths');
  await store.bind([scope.attachmentId], request);
  assert.equal((await source(scope, { 'X-Lucidity-Computer': 'other' })).status, 403);
  assert.equal((await source(scope, { Origin: 'http://127.0.0.1' })).status, 403);
  assert.equal((await source(scope, { 'X-Lucidity-Attachment-Session': 'stale' })).status, 403);
  assert.equal((await source({ ...scope, requestId: uuidv7() })).status, 400);
  assert.deepEqual(await (await source({ ...scope, attachmentId: meta.fileId })).json(), {}, 'plain uploads have no original path');
  const resolved = await (await source()).json() as { source: { path: string } };
  assert.equal(readFileSync(resolved.source.path, 'utf8'), 'generated output');
  const read = await (await post('/attachments/read', { ...scope, offset: 0, length: 4 })).json() as any;
  assert.equal(read.attachment.source, undefined, 'bound reads also omit the source');
  retained.delete(request);
  assert.equal((await source()).status, 400, 'archived or removed request loses path access');
  retained.add(request);
  await store.delete(scope, id => retained.has(id));
  assert.deepEqual(await (await source()).json(), {}, 'deleted attachment loses path access');
});
