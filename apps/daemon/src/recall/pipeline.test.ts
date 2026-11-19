import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createLucidHarness, type ExecutorRunInput } from '@lucidity/runtime';
import type { RecallDocument } from '@lucidity/shared';
import { RuntimeStore } from '../runtimeStore.js';
import { ConversationRecall } from './conversations.js';
import { ProjectRecall } from './projects.js';
import { RecallService } from './service.js';
import { recallContext } from './context.js';
import { recallCommand } from './command.js';

// Fictional records reproduce the session's failure modes, not the owner's actual task history.
function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'recall-session-'));
  const store = new RuntimeStore(join(root, 'runtime.sqlite'));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const source = (id: string, text: string, date: string | undefined, extra: Partial<RecallDocument> = {}): RecallDocument => ({
    id, revision: `${id}-v1`, text, title: id, kind: 'message', authority: 'original', speaker: 'user',
    repoId: 'fixture/app', conversationId: id, recordedAt: date, location: {}, ...extra,
  });
  let documents = [
    ...Array.from({ length: 4 }, (_, n) => source(`old-report-${n}`, 'Billing service not available. Billing service not available fixed.',
      `2026-11-0${n + 1}T09:00:00Z`, { speaker: 'assistant' })),
    source('dropdown', 'The business-key dropdown fix is completed. No billing verification.', '2026-11-10T09:00:00Z'),
    source('correction', 'Correction: billing remains deferred. We completed only the dropdown change. A new release has not been verified.', '2026-11-12T09:00:00Z'),
    source('other-repo', 'Billing service not available is fixed and deployed.', '2026-11-13T09:00:00Z', { repoId: 'other/app' }),
    source('topic', 'Billing service not available is fixed.', '2026-11-14T09:00:00Z', { kind: 'topic', authority: 'derived',
      sourceIds: [{ id: 'old-report-0', revision: 'old-report-0-v1' }] }),
    source('undated', 'An imported billing proposal with no timestamp.', undefined),
  ];
  let generation = 1, account = 'owner';
  const conversations = new ConversationRecall(store, { recallDocuments: () => documents, recallScope: () => String(generation) },
    () => ({ apiUrl: 'https://fixture.invalid', apiKey: account }));
  const service = new RecallService(conversations, new ProjectRecall(async () => { throw new Error('No live API in this fixture'); }), undefined, 'fixture-computer');
  service.enableMemory(store, root);
  return { service, replace(id: string, update?: Partial<RecallDocument>) {
    documents = documents.flatMap(d => d.id !== id ? [d] : update ? [{ ...d, ...update }] : []); generation++;
  }, switchAccount() { account = 'other-owner'; } };
}

test('recent originals recover a cross-conversation correction missed by the strongest lexical matches', async t => {
  const f = fixture(t);
  const query = 'Was Billing service not available already fixed?';
  const matches = f.service.search({ query: 'billing service not available', repoId: 'fixture/app', limit: 3 });
  assert.equal(matches.hits.some(h => h.id === 'correction'), false, 'fixture must reproduce the retrieval miss');
  const inputs: ExecutorRunInput[] = [];
  const harness = createLucidHarness({ persona: 'Fixture', executor: { name: 'fixture', run: async input => {
    inputs.push(input); return { text: 'fixture', sessionId: 'session' };
  } } });
  for (const resume of [undefined, 'session']) {
    const recall = await recallContext(f.service, query, 'fixture/app', () => {});
    assert.ok(recall!.length <= 4500);
    await harness.ask({ user: { name: 'Fixture' }, prompt: query, recall, resume });
  }
  for (const input of inputs) {
    const packet = JSON.parse(JSON.parse(input.userPrompt.split('\n')[1]!).data.recall);
    assert.ok(packet.evidence.some((e: any) => e.id === 'correction' && e.speaker === 'user' && /deferred/.test(e.excerpt)));
    assert.ok(packet.evidence.some((e: any) => e.id.startsWith('old-report') && e.speaker === 'assistant'));
    assert.equal(packet.evidence.some((e: any) => e.id === 'other-repo' || e.authority === 'derived'), false);
    assert.equal(new Set(packet.evidence.map((e: any) => e.id)).size, packet.evidence.length);
    assert.ok(packet.searches.every((s: any) => s.nextOffset === 3));
    assert.match(JSON.stringify(packet.coverage), /Ask history is not yet indexed/);
    assert.match(packet.instruction, /not automatically superseding/);
    for (const evidence of packet.evidence) {
      const link = new URL(evidence.href);
      assert.equal(link.searchParams.get('revision'), evidence.revision);
      const opened = await recallCommand(f.service, { action: 'read', id: evidence.id, revision: evidence.revision });
      assert.ok('document' in opened);
      assert.equal(opened.document.speaker, evidence.speaker);
    }
  }
  assert.equal(inputs[1]!.resume, 'session');
});

test('newest search preserves scope, pagination and unknown dates without treating summaries as originals', t => {
  const f = fixture(t);
  const query = { query: 'billing', repoId: 'fixture/app', order: 'newest', messagesOnly: true, limit: 1 };
  const first = f.service.search(query);
  assert.equal(first.hits[0]!.id, 'correction');
  assert.equal(first.nextOffset, 1);
  assert.equal(f.service.search({ ...query, offset: 1 }).hits[0]!.id, 'dropdown');
  assert.equal(f.service.search({ ...query, repoId: undefined }).hits[0]!.id, 'other-repo');
  assert.equal(f.service.search({ ...query, conversationId: 'old-report-0' }).hits[0]!.id, 'old-report-0');
  assert.equal(f.service.search({ ...query, limit: 20 }).hits.at(-1)!.id, 'undated');
  assert.throws(() => f.service.search({ ...query, order: 'invented' }), /relevance|newest/);
  f.replace('undated', { savedAt: '2026-11-15T09:00:00Z' });
  const saved = f.service.search(query).hits[0]!;
  assert.equal(saved.id, 'undated'); assert.equal(saved.recordedAt, undefined);
  assert.equal(saved.savedAt, '2026-11-15T09:00:00Z');
});

test('changes, deletion, forgetting and account revocation invalidate the recent search too', async t => {
  const f = fixture(t), query = { query: 'billing', repoId: 'fixture/app', order: 'newest', messagesOnly: true };
  const original = f.service.search(query).hits[0]!;
  f.replace('correction', { revision: 'v2', text: 'A changed billing statement.' });
  assert.equal((await f.service.read(original.id, original.revision)).status, 'changed');
  const packet = JSON.parse((await recallContext(f.service, 'Was billing fixed?', 'fixture/app', () => {}))!);
  assert.equal(packet.evidence.some((e: any) => /remains deferred/.test(e.excerpt)), false);
  f.replace('correction');
  assert.equal((await f.service.read(original.id, 'v2')).status, 'unavailable');
  assert.equal(f.service.search(query).hits.some(h => h.id === original.id), false);
  const source = f.service.search({ ...query, conversationId: 'dropdown' }).hits[0]!;
  const saved = (await f.service.memory({ action: 'remember', operationId: randomUUID(), key: 'Fixture decision', text: source.excerpt,
    certainty: 'explicit', sources: [{ id: source.id, revision: source.revision }] })).memories[0]!;
  await f.service.memory({ action: 'forget', operationId: randomUUID(), id: saved.id, expectedVersion: saved.version });
  assert.equal(f.service.search(query).hits.some(h => h.id === source.id), false);
  f.switchAccount();
  const unavailable = await recallContext(f.service, 'Was billing fixed?', 'fixture/app', () => {});
  assert.match(unavailable!, /unavailable, not empty/);
  assert.doesNotMatch(unavailable!, /old-report|dropdown|correction/);
});

test('a fresh session receives a complete original and openable citation with its memory', async t => {
  const f = fixture(t);
  const original = f.service.search({ query: 'dropdown', conversationId: 'dropdown' }).hits[0]!;
  await f.service.memory({ action: 'remember', operationId: randomUUID(), key: 'Dropdown decision',
    text: 'The dropdown was completed, billing was not verified.', certainty: 'explicit',
    sources: [{ id: original.id, revision: original.revision }] });
  const harness = createLucidHarness({ persona: 'Fixture', executor: { name: 'fixture', run: async input => {
    const { data } = JSON.parse(input.userPrompt.split('\n')[1]!);
    assert.ok(data.memory.length <= 2000);
    const memory = JSON.parse(data.memory).memories[0];
    assert.equal(memory.sources[0].excerpt, original.excerpt);
    assert.equal(memory.sources[0].excerptTruncated, false);
    assert.equal(memory.sources[0].speaker, 'user');
    const url = new URL(memory.sources[0].href);
    const result = await recallCommand(f.service, { action: 'read', id: url.searchParams.get('id'),
      revision: url.searchParams.get('revision'), owner: url.searchParams.get('owner') });
    assert.ok('document' in result && result.document.text === original.excerpt);
    return { text: 'The dropdown was completed.' };
  } } });
  await harness.ask({ user: { name: 'Fixture' }, prompt: 'What was completed?',
    memory: await f.service.memoryContext('dropdown') });
  f.switchAccount();
  await assert.rejects(f.service.memoryContext('dropdown'), /another pairing/);
});
