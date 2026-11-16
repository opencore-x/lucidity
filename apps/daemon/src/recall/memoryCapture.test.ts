import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RuntimeStore, conversationKey } from '../runtimeStore.js';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { ConversationRecall } from './conversations.js';
import { ProjectRecall } from './projects.js';
import { RecallService } from './service.js';
import { recallCommand } from './command.js';
import { withCurrentContext } from '@lucidity/runtime';

const fact = 'At Acme we serviced seven machines.';
function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'memory-capture-'));
  mkdirSync(join(root, '.git'));
  const store = new RuntimeStore(join(root, 'runtime.sqlite'));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  let allowed = true;
  const registry = new WorkspaceRegistry(store, () => allowed ? [{ id: 'visits/log', path: root }] : [], join(root, 'workers'));
  const service = (key = 'user-a') => {
    const recall = new RecallService(new ConversationRecall(store, registry, () => ({ apiUrl: 'https://fixture.invalid', apiKey: key })),
      new ProjectRecall(async () => { throw new Error('No network in fixture'); }), undefined, 'computer');
    recall.enableMemory(store, root);
    return recall;
  };
  const start = (prompt = fact, extra = {}) => {
    const request = { kind: 'code' as const, mode: 'in-place' as const, id: randomUUID(), repoId: 'visits/log', senderKind: 'human' as const, prompt, ...extra };
    store.accept(request);
    return request;
  };
  return { root, store, registry, service, start, revoke: () => { allowed = false; } };
}
const remember = (extra = {}) => ({ action: 'remember', key: 'Acme visit', text: fact,
  operationId: randomUUID(), certainty: 'explicit', ...extra });

test('current-turn capture survives completion and fresh service without guessing message IDs', async t => {
  const f = fixture(t), service = f.service();
  const request = f.start(`Remember that ${fact}`);
  assert.equal(f.registry.recallDocuments().length, 0, 'unfinished prompts are not normally indexed');
  const result = await recallCommand(service, { action: 'memory', command: remember() }, request.id);
  assert.ok('memories' in result);
  const saved = result.memories[0]!;
  assert.equal(saved.provenance, 'source');
  const source = saved.sources[0]!;
  assert.equal((await service.read(source.id, source.revision)).status, 'available');
  f.store.append(request.id, { type: 'done', text: 'Saved.' });
  const fresh = f.service();
  const memory = await fresh.memoryContext('How many machines at Acme?');
  const prompt = withCurrentContext('How many machines at Acme?', { memory });
  const injected = JSON.parse(JSON.parse(prompt.split('\n')[1]!).data.memory).memories[0];
  assert.equal(injected.sources[0].excerpt, request.prompt);
  assert.equal(injected.sources[0].excerptTruncated, false);
  assert.equal(injected.sources[0].href, source.href);
  assert.equal(f.registry.recallDocuments().filter(d => d.id === source.id).length, 1);
  assert.throws(() => f.service('user-b'), /another pairing/);
  await assert.rejects(service.memory(remember({ key: 'Stale', currentSourceQuote: fact }), request.id), /active user turn/);
});

test('generic requests, agent messages and guessed body IDs never become supporting user evidence', async t => {
  const f = fixture(t), service = f.service();
  for (const request of [f.start('Remember what I told you earlier.'), f.start(fact, { senderKind: 'agent' })]) {
    const result = await service.memory(remember({ key: request.id }), request.id);
    assert.deepEqual(result.memories[0]!.sources, []);
    assert.equal(result.memories[0]!.evidenceStatus, 'unknown');
  }
  const current = f.start();
  const result = await recallCommand(service, { action: 'memory', requestId: current.id,
    command: remember({ key: 'Guessed', requestId: current.id }) });
  assert.ok('memories' in result);
  assert.deepEqual(result.memories[0]!.sources, []);
  await assert.rejects(service.memory(remember({ currentSourceQuote: 'We serviced nine machines.' }), current.id), /quote/);
});

test('explicit earlier sources are preserved; current quotes bind paraphrases and corrections', async t => {
  const f = fixture(t), service = f.service();
  const earlier = f.start();
  f.store.append(earlier.id, { type: 'done', text: 'Acknowledged.' });
  const original = service.search({ query: 'Acme', messagesOnly: true }).hits.find(h => h.speaker === 'user')!;
  const current = f.start('Remember that earlier visit.');
  const saved = (await service.memory(remember({ sources: [{ id: original.id, revision: original.revision }] }), current.id)).memories[0]!;
  assert.equal(saved.sources[0]!.id, original.id);
  const correction = f.start('Correction: we serviced eight machines at Acme, not seven.');
  const updated = (await service.memory({ action: 'correct', operationId: randomUUID(), id: saved.id,
    expectedVersion: saved.version, text: 'Acme: eight machines', certainty: 'explicit',
    currentSourceQuote: correction.prompt }, correction.id)).memories[0]!;
  assert.notEqual(updated.sources[0]!.id, original.id);
  assert.equal(updated.history[0]!.sources[0]!.id, original.id);
  const read = await service.read(updated.sources[0]!.id, updated.sources[0]!.revision);
  assert.ok(read.status === 'available' && read.document.text === correction.prompt);
});

test('steering changes, forgetting, cleared history and revoked repositories hide captured originals', async t => {
  const f = fixture(t), service = f.service(), request = f.start('New topic.');
  f.registry.recordOverviewSteering(request.id, 'steer', fact);
  const saved = (await service.memory(remember(), request.id)).memories[0]!;
  const source = saved.sources[0]!;
  f.registry.recordOverviewSteering(request.id, 'steer', 'Correction: eight machines.');
  assert.equal((await service.read(source.id, source.revision)).status, 'changed');
  assert.equal(await service.memoryContext('Acme'), undefined);
  await service.memory({ action: 'forget', operationId: randomUUID(), id: saved.id, expectedVersion: saved.version });
  assert.equal((await service.read(source.id, source.revision)).status, 'unavailable');
  f.store.set('checkout-conversations', conversationKey(request), { revision: 'new', clearedThrough: request.id });
  assert.equal(f.registry.recallDocuments().some(doc => doc.id === source.id), false);
  assert.deepEqual(f.registry.memoryTurnSources(request.id), []);
  f.revoke();
  assert.equal(f.registry.recallDocuments().length, 0);
});

test('remembering an identical unsourced fact with a current original upgrades provenance once', async t => {
  const f = fixture(t), service = f.service();
  const old = (await service.memory(remember())).memories[0]!;
  const request = f.start();
  const command = remember();
  const sourced = (await service.memory(command, request.id)).memories[0]!;
  assert.equal(sourced.id, old.id);
  assert.equal(sourced.version, old.version + 1);
  assert.equal(sourced.sources.length, 1);
  assert.equal(sourced.history[0]!.sources.length, 0);
  assert.equal((await service.memory(command, request.id)).memories[0]!.version, sourced.version);
});

test('interrupted capture keeps its original across restart, then deletion revokes it', async t => {
  const f = fixture(t), service = f.service(), workerId = randomUUID();
  const request = f.start(fact, { workerId, mode: 'worktree' as const });
  f.store.set('workers', workerId, { workerId, repoId: request.repoId, title: 'Fixture', state: 'ready',
    conversationId: conversationKey(request) });
  const source = (await service.memory(remember(), request.id)).memories[0]!.sources[0]!;
  assert.equal((await f.service().read(source.id, source.revision)).status, 'available');
  f.store.delete('workers', workerId);
  assert.equal((await f.service().read(source.id, source.revision)).status, 'unavailable');
  assert.equal(await f.service().memoryContext('Acme'), undefined);
});

test('fresh personal history lookup searches authorized conversations outside the code checkout', async t => {
  const { recallContext } = await import('./context.js');
  const { codeRecallRepository } = await import('./query.js');
  const a = fixture(t), service = a.service(), request = a.start(`Remember that ${fact}`);
  await service.memory(remember(), request.id);
  a.store.append(request.id, { type: 'done', text: 'Saved.' });
  const query = "How many machines did we do in yesterday's visit to Acme?";
  const scope = codeRecallRepository(query, 'unrelated/code');
  const packet = JSON.parse((await recallContext(a.service(), query, scope, () => {}))!);
  assert.deepEqual(packet.scope, { repositories: 'all' });
  assert.ok(packet.evidence.some((e: any) => e.speaker === 'user' && e.excerpt.includes(fact) && e.href));
  const b = fixture(t), freshB = b.service('user-b');
  const empty = JSON.parse((await recallContext(freshB, query, scope, () => {}))!);
  assert.deepEqual(empty.evidence, []);
  assert.equal(await freshB.memoryContext(query), undefined);
  assert.doesNotMatch(JSON.stringify(empty), /seven/);
});
