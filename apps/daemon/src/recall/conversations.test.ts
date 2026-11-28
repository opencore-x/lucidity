import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { RuntimeStore, conversationKey } from '../runtimeStore.js';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { ConversationRecall } from './conversations.js';
import { recallContext } from './context.js';
import type { RecallReadResult } from '@lucidity/shared';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'recall-'));
  mkdirSync(join(root, '.git'));
  let store = new RuntimeStore(join(root, 'runtime.sqlite'));
  let repos = [{ id: 'org-a/same-name', path: root }, { id: 'org-b/same-name', path: root }];
  let account = { apiUrl: 'https://fixture.invalid', apiKey: 'owner' };
  let registry = new WorkspaceRegistry(store, () => repos);
  let recall = new ConversationRecall(store, registry, () => account);
  const add = (prompt: string, repoId = repos[0]!.id, workerId?: string) => {
    const id = uuidv7();
    store.accept({ id, kind: 'code', senderKind: 'human', mode: 'in-place', repoId, workerId, prompt, stream: true });
    store.append(id, { type: 'done', text: 'Acknowledged.' });
    return id;
  };
  return { root, add, get store() { return store; }, get registry() { return registry; }, get recall() { return recall; },
    setRepos: (value: typeof repos) => { repos = value; }, switchAccount: () => { account = { ...account, apiKey: 'other' }; },
    restart: () => { store.close(); store = new RuntimeStore(join(root, 'runtime.sqlite')); registry = new WorkspaceRegistry(store, () => repos); recall = new ConversationRecall(store, registry, () => account); },
    close: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('searches old originals without a summary, paginates and distinguishes same-name repositories', () => {
  const f = fixture();
  try {
    const oldest = f.add('Keep Lucidity and borrow Pi Durable ideas because our native task integration already works.');
    for (let n = 0; n < 30; n++) f.add(`Later unrelated discussion ${n}`);
    f.add('Replace everything with Pi Durable', 'org-b/same-name');
    const result = f.recall.search({ query: 'Pi Durable', repoId: 'org-a/same-name' });
    assert.equal(result.hits.length, 1);
    assert.equal(result.hits[0]!.location.source?.requestId, oldest);
    assert.match(result.hits[0]!.excerpt, /native task integration/);
    const first = f.recall.search({ query: 'Pi Durable', limit: 1 });
    assert.equal(first.nextOffset, 1);
    const second = f.recall.search({ query: 'Pi Durable', limit: 1, offset: first.nextOffset });
    assert.notEqual(second.hits[0]!.id, first.hits[0]!.id);
    assert.equal(second.nextOffset, undefined);
    assert.equal(f.recall.search({ query: 'totally-absent-keyword' }).hits.length, 0);
    assert.equal(f.recall.search({ query: '" OR * NEAR(' }).hits.length, 0);
    assert.throws(() => f.recall.search({ query: 'Pi', limit: 100 }), /20/);
  } finally { f.close(); }
});

test('source changes persist before indexing, survive restart and reject old revisions', () => {
  const f = fixture();
  try {
    const id = f.add('Architecture choice');
    f.registry.recordOverviewSteering(id, 'choice', 'Choose SQLite');
    const old = f.recall.search({ query: 'SQLite' }).hits[0]!;
    f.registry.recordOverviewSteering(id, 'choice', 'Choose Postgres');
    f.restart(); // No intervening search; durable invalidation must survive.
    assert.equal(f.recall.search({ query: 'SQLite' }).hits.length, 0);
    assert.equal(f.recall.read(old.id, old.revision).status, 'changed');
    assert.equal(f.recall.search({ query: 'Postgres' }).hits.length, 1);
    assert.throws(() => f.store.transaction(() => { f.store.recall.sync('failed', []); throw new Error('simulated crash'); }), /crash/);
    f.restart();
    assert.equal(f.recall.search({ query: 'Postgres' }).hits.length, 1);
  } finally { f.close(); }
});

test('clearing Main and removing access invalidate search and source opening', async () => {
  const f = fixture();
  try {
    f.add('Retain silverfish detail');
    const old = f.recall.search({ query: 'silverfish' }).hits[0]!;
    await f.registry.command({ action: 'clear-history', checkout: true, repoId: 'org-a/same-name' }, 'clear');
    f.restart();
    assert.equal(f.recall.search({ query: 'silverfish' }).hits.length, 0);
    assert.equal(f.recall.read(old.id, old.revision).status, 'unavailable');
    f.add('New silverfish detail');
    const next = f.recall.search({ query: 'silverfish' }).hits[0]!;
    f.setRepos([]);
    assert.equal(f.recall.read(next.id, next.revision).status, 'unavailable');
    assert.equal(f.recall.search({ query: 'silverfish' }).hits.length, 0);
  } finally { f.close(); }
});

test('archived and imported history stays searchable until its worker is deleted', () => {
  const f = fixture();
  try {
    const workerId = uuidv7(), repoId = 'org-a/same-name';
    f.store.set('workers', workerId, { workerId, repoId, title: 'Archived', state: 'archived',
      conversationId: conversationKey({ kind: 'code', repoId, workerId }),
      legacyMessages: [{ id: 'imported', role: 'user', text: 'Imported silverfish choice' }] });
    f.add('Archived silverfish detail', repoId, workerId);
    assert.equal(f.recall.search({ query: 'silverfish' }).hits.length, 2);
    f.store.delete('workers', workerId);
    f.restart();
    assert.equal(f.recall.search({ query: 'silverfish' }).hits.length, 0);
  } finally { f.close(); }
});

test('another pairing cannot inherit local recall, including after restart', () => {
  const f = fixture();
  try {
    f.add('Private silverfish decision');
    f.recall.search({ query: 'silverfish' });
    f.switchAccount();
    assert.throws(() => f.recall.search({ query: 'silverfish' }), /another pairing/);
    f.restart();
    assert.throws(() => f.recall.search({ query: 'silverfish' }), /another pairing/);
  } finally { f.close(); }
});

test('source reads include later corrections and never include another conversation', () => {
  const f = fixture();
  try {
    f.add('Choose Postgres for storage.');
    f.add('Correction: use local SQLite instead.');
    f.add('Unrelated private project', 'org-b/same-name');
    const source = f.recall.search({ query: 'Postgres' }).hits[0]!;
    const result = f.recall.read(source.id, source.revision);
    assert.equal(result.status, 'available');
    if (result.status === 'available') {
      assert.ok(result.related.some(h => h.excerpt.includes('Correction: use local SQLite')));
      assert.equal(result.related.some(h => h.repoId !== source.repoId), false);
    }
  } finally { f.close(); }
});

test('original messages retain speakers and distinct saved timestamps, including imported assistants', () => {
  const f = fixture();
  try {
    f.add('Billing must remain deferred.');
    const user = f.recall.search({ query: 'Billing' }).hits[0]!;
    const assistant = f.recall.search({ query: 'Acknowledged' }).hits[0]!;
    assert.equal(user.speaker, 'user'); assert.equal(assistant.speaker, 'assistant');
    assert.equal(user.authority, 'original'); assert.equal(assistant.authority, 'original');
    assert.ok(user.savedAt); assert.equal(user.recordedAt, undefined);
    assert.equal(user.savedAt, assistant.savedAt);
    const workerId = uuidv7(), repoId = 'org-a/same-name';
    f.store.set('workers', workerId, { workerId, repoId, title: 'Imported', state: 'archived',
      conversationId: conversationKey({ kind: 'code', repoId, workerId }),
      legacyMessages: [{ id: 'legacy', role: 'assistant', text: 'Billing allegedly completed.' }] });
    const imported = f.recall.search({ query: 'allegedly' }).hits[0]!;
    assert.equal(imported.speaker, 'assistant');
    assert.equal(imported.savedAt, undefined, 'missing imported timestamps must not be invented');
    f.restart();
    const read = f.recall.read(imported.id, imported.revision);
    assert.equal(read.status, 'available');
    if (read.status === 'available') assert.equal(read.document.speaker, 'assistant');
  } finally { f.close(); }
});

test('quoted phrases and identifiers constrain search, and newest orders only relevant matches', () => {
  const f = fixture();
  try {
    const phrase = f.add('The corruption came from selector 0 being reused as the background.');
    f.add('The selector moved to 1 after the 0 check.');
    const commit = f.add('Fixed in b932f16 by guarding the allocator.');
    f.add('Allocator notes without the commit.');
    for (let n = 0; n < 30; n++) f.add(`Later status 0 of ${n}`);
    const quoted = f.recall.search({ query: '"selector 0"', order: 'newest', messagesOnly: true, limit: 5 });
    assert.deepEqual(quoted.hits.map(h => h.location.source?.requestId), [phrase], 'only the exact phrase matches');
    const identified = f.recall.search({ query: 'allocator b932f16', order: 'newest', messagesOnly: true, limit: 5 });
    assert.deepEqual(identified.hits.map(h => h.location.source?.requestId), [commit], 'an identifier is required');
    const loose = f.recall.search({ query: 'selector 0', order: 'newest', messagesOnly: true, limit: 5 });
    assert.ok(loose.hits.every(h => /selector/.test(h.excerpt)), 'a lone 0 is too common to match on its own');
    assert.equal(f.recall.search({ query: '"unbalanced quote' }).hits.length, 0);
  } finally { f.close(); }
});

test('newest reaches a later correction behind many older exact matches, and a short hash finds the full one', () => {
  const f = fixture();
  try {
    for (let n = 0; n < 105; n++) f.add(`selector 0 ${n}`);
    const correction = f.add('Correction after more testing: the selector 0 overlap came back on the second screen and still needs the allocator guard.');
    const newest = f.recall.search({ query: '"selector 0"', order: 'newest', messagesOnly: true, limit: 5 });
    assert.equal(newest.hits[0]!.location.source?.requestId, correction, 'the latest exact match comes first however it ranks');
    const full = f.add('Fixed in b932f16fdb023c30e3049c9ddef75254b4e7b0f3 by guarding the allocator.');
    f.add('Unrelated fix in b932f17aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.');
    const short = f.recall.search({ query: 'allocator b932f16', limit: 5 });
    assert.deepEqual(short.hits.map(h => h.location.source?.requestId), [full]);
  } finally { f.close(); }
});

test('automatic recall keeps a quoted phrase whole', async () => {
  const f = fixture();
  try {
    const phrase = f.add('Selector 0 was reused as the background and corrupted the screen.');
    const other = f.add('Selector 1 is fixed now after the reset.');
    const packet = JSON.parse((await recallContext({ search: input => f.recall.search(input), read: async (id, revision) => f.recall.read(id, revision) as RecallReadResult }, 'Was "selector 0" fixed?', 'org-a/same-name', () => {}))!);
    assert.equal(packet.searches[0].query, '"selector 0"');
    const ids = packet.evidence.filter((e: any) => e.relation === 'match').map((e: any) => e.id);
    const byRequest = (requestId: string) => f.recall.search({ query: requestId === phrase ? 'background' : 'reset' }).hits[0]!.id;
    assert.ok(ids.includes(byRequest(phrase)));
    assert.ok(!ids.includes(byRequest(other)), 'a message about selector 1 is not a match');
  } finally { f.close(); }
});
