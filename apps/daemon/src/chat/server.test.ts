import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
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

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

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
