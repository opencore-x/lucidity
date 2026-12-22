import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CONVERSATION_SEARCH_BATCH, CONVERSATION_SEARCH_HITS, WorkspaceSnapshotSchema } from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { conversationKey, RuntimeStore } from '../runtimeStore.js';
import { WorkspaceRegistry } from './workspaceRegistry.js';

test('find reads bounded text batches and nearby context across 1,200 durable turns', async t => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-search-'));
  mkdirSync(join(root, '.git'));
  const store = new RuntimeStore(join(root, 'runs.sqlite'));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const repoId = 'fixture/repo', workerId = uuidv7();
  const registry = new WorkspaceRegistry(store, () => [{ id: repoId, path: root }, { id: 'fixture/other', path: root }]);
  store.set('workers', workerId, { workerId, repoId, title: 'Fixture worker', state: 'ready',
    conversationId: conversationKey({ kind: 'code', repoId, workerId }) });
  const main = { repoId, checkout: true };
  const worker = { repoId, workerId };
  const ids = [];
  for (let index = 0; index < 1_200; index++) {
    const id = uuidv7();
    ids.push(id);
    store.accept({ id, kind: 'code', senderKind: 'human', mode: 'in-place', repoId, stream: true, prompt: `Review item ${index}` });
    store.append(id, { type: 'done', text: index === 27 ? 'The **Trail** marker uses [literal brackets].' : 'Fixture response' });
  }
  const workerTurn = uuidv7();
  store.accept({ id: workerTurn, kind: 'code', senderKind: 'human', mode: 'worktree', repoId, workerId,
    stream: true, prompt: 'Worker review' });
  store.append(workerTurn, { type: 'delta', text: 'The worker found its own ' });
  store.append(workerTurn, { type: 'delta', text: 'Trail marker.' });
  const steer = uuidv7();
  registry.recordOverviewSteering(workerTurn, steer, 'Use the alternate trail');
  store.append(workerTurn, { type: 'done', text: 'Ready to proceed.' });

  // A full history or attachment read should fail this test even if its result is then sliced.
  const readCommands = store.commands, readRun = store.read;
  store.commands = () => assert.fail('Find must never hydrate history pages');
  store.read = () => assert.fail('Find must never hydrate an event ledger');
  let maxRows = 0, rowReads = 0, maxPayload = 0;
  const read = store.conversationSearchIds.bind(store);
  store.conversationSearchIds = (...args) => {
    const rows = read(...args);
    maxRows = Math.max(maxRows, rows.length);
    rowReads += rows.length;
    return rows;
  };
  const scan = async (query: string, before?: string, scope = main as typeof main | typeof worker, revision = '0') => {
    const result = WorkspaceSnapshotSchema.parse(await registry.command({ action: 'conversation-search', ...scope, revision,
      conversationSearch: { kind: 'scan', query, before } }));
    maxPayload = Math.max(maxPayload, Buffer.byteLength(JSON.stringify(result)));
    assert.equal(result.runs, undefined);
    assert.equal(result.conversationSearch?.kind, 'scan');
    return result.conversationSearch!;
  };
  const context = async (query: string, turnId: string, scope = main as typeof main | typeof worker, revision = '0') => {
    const result = WorkspaceSnapshotSchema.parse(await registry.command({ action: 'conversation-search', ...scope, revision,
      conversationSearch: { kind: 'context', query, turnId } }));
    assert.equal(result.conversationSearch?.kind, 'context');
    return result.conversationSearch!;
  };
  const exhaustive = async (query: string) => {
    const hits = [];
    let before, requests = 0;
    do {
      const page = await scan(query, before);
      assert.equal(page.partial, false);
      if (page.nextBefore) assert.notEqual(page.nextBefore, before);
      hits.push(...page.hits);
      before = page.nextBefore;
      assert.ok(++requests < 200);
    } while (before);
    return { hits, requests };
  };

  const start = performance.now();
  const trail = await exhaustive('TRAIL marker');
  const elapsed = performance.now() - start;
  assert.deepEqual(trail.hits, [ids[27]]);
  assert.equal((await exhaustive('missing fixture phrase')).hits.length, 0);
  const repeated = await exhaustive('Fixture response');
  assert.deepEqual(repeated.hits, ids.filter((_, index) => index !== 27).reverse());
  assert.equal((await scan('Fixture response')).hits.length, CONVERSATION_SEARCH_HITS);
  assert.ok(maxRows <= CONVERSATION_SEARCH_BATCH + 1);
  assert.ok(maxPayload < 1_000);
  const reverse = async (after?: string, revision = '0') => {
    const snapshot = WorkspaceSnapshotSchema.parse(await registry.command({ action: 'conversation-search', ...main, revision,
      conversationSearch: { kind: 'scan-newer', query: 'Fixture response', after } }));
    assert.equal(snapshot.conversationSearch?.kind, 'scan-newer');
    return snapshot.conversationSearch!;
  };
  const reverseHits = [];
  let after = ids[1121], reverseReads = 0;
  do {
    const page = await reverse(after);
    if (page.nextAfter) assert.notEqual(page.nextAfter, after);
    reverseHits.push(...page.hits);
    after = page.nextAfter;
    assert.ok(++reverseReads < 20);
  } while (after);
  assert.deepEqual(reverseHits, ids.slice(1122));
  assert.equal((await reverse()).hits[0], ids[0]);
  await assert.rejects(reverse(workerTurn), /no longer in this conversation/);
  const nearby = await context('trail marker', ids[27]!);
  assert.ok(nearby.messages.some(({ text }) => text === 'Review item 26'));
  assert.ok(nearby.messages.some(({ text }) => text === 'Review item 28'));
  assert.equal(nearby.messages.find(({ match }) => !!match)?.text, 'The Trail marker uses [literal brackets].');
  assert.deepEqual((await scan('trail marker', undefined, worker)).hits, [workerTurn]);
  assert.ok((await context('alternate trail', workerTurn, worker)).messages.some(message => message.match));
  await assert.rejects(context('Trail marker', workerTurn), /no longer in this conversation/);
  await assert.rejects(scan('Trail marker', workerTurn), /no longer in this conversation/);
  await assert.rejects(scan('Trail marker', undefined, { ...worker, repoId: 'fixture/other' }), /worktree is unavailable/);

  const revision = uuidv7();
  store.commands = readCommands; store.read = readRun;
  await registry.command({ action: 'clear-history', ...main, revision: '0' }, revision);
  assert.deepEqual(registry.snapshot().checkoutRevisions, [{ repoId, revision }]);
  await assert.rejects(scan('Trail marker'), /conversation changed/);
  await assert.rejects(reverse(ids[1121], revision), /no longer in this conversation/);
  assert.deepEqual((await reverse(undefined, revision)).hits, []);
  await assert.rejects(context('Trail marker', ids[27]!, main, revision), /no longer in this conversation/);
  assert.deepEqual((await scan('Trail marker', undefined, main, revision)).hits, []);
  assert.deepEqual((await scan('Trail marker', undefined, worker)).hits, [workerTurn]);
  t.diagnostic(JSON.stringify({ turns: 1200, firstScanMs: Math.round(elapsed * 10) / 10,
    firstScanRequests: trail.requests, maxRowsPerRead: maxRows, maxScanReplyBytes: maxPayload, totalScannedRows: rowReads }));
});

test('find reports partial coverage when saved text exceeds its scan budget', async t => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-search-'));
  mkdirSync(join(root, '.git'));
  const store = new RuntimeStore(join(root, 'runs.sqlite'));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const repoId = 'fixture/repo';
  const registry = new WorkspaceRegistry(store, () => [{ id: repoId, path: root }]);
  const id = uuidv7();
  store.accept({ id, kind: 'code', senderKind: 'human', mode: 'in-place', repoId, stream: true, prompt: 'Long reply' });
  store.append(id, { type: 'done', text: 'a'.repeat(60_000) + ' outside the budget' });
  const steer = uuidv7();
  store.set('overview-steering', id, { [steer]: 'b'.repeat(100_000) + ' outside the budget' });
  const get = store.get.bind(store);
  store.get = (bucket, key) => {
    assert.notEqual(bucket, 'overview-steering', 'oversized steering is never hydrated for Find');
    return get(bucket, key);
  };
  const response = await registry.command({ action: 'conversation-search', repoId, checkout: true, revision: '0',
    conversationSearch: { kind: 'scan', query: 'outside the budget' } });
  assert.deepEqual(response.conversationSearch, { kind: 'scan', revision: '0', hits: [], partial: true, nextBefore: undefined });
});

test('Find returns the selected occurrence even outside the first excerpt', async t => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-search-'));
  mkdirSync(join(root, '.git'));
  const store = new RuntimeStore(join(root, 'runs.sqlite'));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const repoId = 'fixture/repo', turnId = uuidv7();
  const registry = new WorkspaceRegistry(store, () => [{ id: repoId, path: root }]);
  store.accept({ id: turnId, kind: 'code', senderKind: 'human', mode: 'in-place', repoId, stream: true, prompt: 'question' });
  store.append(turnId, { type: 'done', text: 'tag first ' + 'a'.repeat(2000) + ' tag final' });
  const read = async (id: string, index: number | 'last', query = 'tag') => {
    const snapshot = WorkspaceSnapshotSchema.parse(await registry.command({ action: 'conversation-search', repoId, checkout: true, revision: '0',
      conversationSearch: { kind: 'occurrence', query, turnId: id, index } }));
    assert.equal(snapshot.conversationSearch?.kind, 'occurrence');
    const result = snapshot.conversationSearch!;
    const marked = result.messages.filter(message => message.match);
    assert.equal(marked.length, 1);
    const { text, match, role } = marked[0]!;
    assert.equal(text.slice(...match!), query);
    assert.ok(text.length <= 1602);
    return { index: result.index, total: result.total, role, tail: text.slice(match![0], match![1] + 20) };
  };
  assert.deepEqual(await read(turnId, 0), { index: 0, total: 2, role: 'assistant', tail: 'tag first aaaaaaaaaaaaa' });
  assert.deepEqual(await read(turnId, 1), { index: 1, total: 2, role: 'assistant', tail: 'tag final' });
  assert.deepEqual(await read(turnId, 'last'), await read(turnId, 1));
  await assert.rejects(read(turnId, 2), /turn changed/);

  const steered = uuidv7();
  store.accept({ id: steered, kind: 'code', senderKind: 'human', mode: 'in-place', repoId, stream: true, prompt: 'tag prompt' });
  store.append(steered, { type: 'delta', text: 'tag interim' });
  registry.recordOverviewSteering(steered, uuidv7(), 'tag steering');
  store.append(steered, { type: 'done', text: 'tag reply and **tag** reply' });
  assert.deepEqual(await Promise.all([0, 1, 2, 3, 4].map(async index => {
    const hit = await read(steered, index);
    return [hit.total, hit.role, hit.tail];
  })), [
    [5, 'user', 'tag prompt'], [5, 'assistant', 'tag interim'], [5, 'user', 'tag steering'],
    [5, 'assistant', 'tag reply and tag reply'], [5, 'assistant', 'tag reply'],
  ]);

  const denseTurn = uuidv7();
  store.accept({ id: denseTurn, kind: 'code', senderKind: 'human', mode: 'in-place', repoId, stream: true, prompt: 'question' });
  store.append(denseTurn, { type: 'done', text: 'z'.repeat(47_000) });
  const dense = await read(denseTurn, 'last', 'z');
  assert.equal(dense.index, 46_999);
  assert.equal(dense.total, 47_000);
});
