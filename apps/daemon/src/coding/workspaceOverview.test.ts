import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceOverviews, isSummaryMetadataEvent } from './workspaceOverview.js';
import { overviewEntry } from './overviewSources.js';

const entry = (text: string, requestId = text, role: 'user' | 'assistant' = 'user', outcome?: string) =>
  overviewEntry({ conversationId: 'a', messageId: requestId, requestId, kind: role === 'user' ? 'prompt' : 'reply' }, role, text, outcome);
const topic = (source = 's0') => ({ id: null as string | null, mergedFrom: [] as string[], title: 'Toasts', summary: 'You chose an inset overlay.',
  sources: [source], decisions: [{ text: 'Use an inset overlay.', sources: [source], completionSources: [] as string[] }] });
const update = (source = 's0') => ({ title: 'Notification styling', summary: 'You are refining notification styling.', topics: [topic(source)] });
function fixture() {
  const rows = new Map<string, unknown>();
  const store = { get: <T>(bucket: string, id: string) => rows.get(`${bucket}:${id}`) as T | undefined,
    set: (bucket: string, id: string, value: unknown) => { rows.set(`${bucket}:${id}`, value); },
    delete: (bucket: string, id: string) => { rows.delete(`${bucket}:${id}`); },
    list: <T>(bucket: string) => [...rows].filter(([key]) => key.startsWith(`${bucket}:`)).map(([, value]) => value as T) };
  return { rows, store, service: new WorkspaceOverviews(store) };
}

test('reads do not generate work, including legacy failures; accepted metadata waits for a successful turn', () => {
  const { service, store } = fixture(), entries = [entry('Use an inset overlay.', 'run')];
  store.set('conversation-overviews', 'a', { recovery: { phase: 'paused' }, failedFingerprint: 'old' });
  assert.deepEqual(service.read('a', entries), { status: 'empty' });
  const context = service.context('a', entries);
  assert.deepEqual(service.suggest('run', 'a', entries, context.revision, update()), { accepted: true, published: false });
  assert.equal(service.peek('a'), undefined);
  service.finish('run', 'a', [...entries, entry('Done.', 'run', 'assistant', 'done')], true);
  assert.equal(service.read('a', entries).status, 'ready');
  const saved = service.peek('a')!;
  assert.equal(saved.topics[0]!.decisionSources![0]![0]!.requestId, 'run');
  assert.deepEqual(service.read('a', [...entries, entry('New question')]), { status: 'ready', overview: saved });
});

test('current completion resolves to the actual saved final reply, never to its request', () => {
  const { service } = fixture(), entries = [entry('Use an overlay.', 'run')];
  const context = service.context('a', entries), content = update();
  content.topics[0]!.sources.push(context.finalReplySourceId);
  content.topics[0]!.decisions[0]!.completionSources = [context.finalReplySourceId];
  service.suggest('run', 'a', entries, context.revision, content);
  const reply = entry('Implemented the overlay; browser checks passed.', 'run', 'assistant', 'done');
  service.finish('run', 'a', [...entries, reply], true);
  assert.deepEqual(service.peek('a')!.topics[0]!.decisionCompletionSources![0], [reply.source]);
});

test('incremental updates retain untouched topics and require current context', () => {
  const { service } = fixture(), first = [entry('Use an inset overlay.', 'run')];
  service.suggest('run', 'a', first, service.context('a', first).revision, update());
  service.finish('run', 'a', first, true);
  const previous = service.peek('a')!, entries = [...first, entry('Improve devices', 'next')];
  const context = service.context('a', entries);
  const added = { title: null, summary: null, topics: [{ ...topic('s1'), title: 'Devices' }] };
  service.suggest('next', 'a', entries, context.revision, added);
  service.finish('next', 'a', entries, true);
  const saved = service.peek('a')!;
  assert.equal(saved.title, previous.title);
  assert.deepEqual(saved.topics[0], previous.topics[0]);
  assert.equal(saved.topics.length, 2);
  assert.throws(() => service.suggest('next', 'a', entries, context.revision, added), /context changed/);
  const merge = { ...topic('s1'), id: saved.topics[0]!.id!, mergedFrom: [saved.topics[1]!.id!] };
  service.suggest('next', 'a', entries, service.context('a', entries).revision, { title: null, summary: null, topics: [merge] });
  service.finish('next', 'a', entries, true);
  assert.equal(service.peek('a')!.topics.length, 1);
});

test('unknown sources, assistant decisions and incomplete replies cannot be cited as completion', () => {
  const { service } = fixture();
  const entries = [entry('Use an overlay.', 'run'), entry('Maybe move it.', 'old', 'assistant', 'error')];
  const revision = service.context('a', entries).revision;
  assert.throws(() => service.suggest('run', 'a', entries, revision, update('s99')), /unsupplied/);
  assert.throws(() => service.suggest('run', 'a', entries, revision, update('s1')), /assistant/);
  const completed = update(); completed.topics[0]!.decisions[0]!.completionSources = ['s1'];
  assert.throws(() => service.suggest('run', 'a', entries, revision, completed), /Completion/);
  const invalid = update(); invalid.topics[0]!.id = 'invented';
  assert.throws(() => service.suggest('run', 'a', entries, revision, invalid), /identity/);
  assert.equal(service.peek('a'), undefined);
});

test('steering, cleared conversations, cancellation and competing updates cannot publish stale metadata', () => {
  for (const change of ['steering', 'clear', 'hidden', 'cancel', 'competing']) {
    const { service, store } = fixture(), entries = [entry('Use an overlay.', 'run')];
    service.suggest('run', 'a', entries, service.context('a', entries).revision, update());
    if (change === 'hidden') store.set('memory-hidden-conversations', 'a', true);
    if (change === 'competing') store.set('conversation-overviews', 'a', { overview: { title: 'Newer' } });
    service.finish('run', change === 'clear' ? 'b' : 'a', change === 'steering' ? [...entries, entry('Correction')] : entries, change !== 'cancel');
    assert.equal(service.peek('a')?.title, change === 'competing' ? 'Newer' : undefined);
    assert.equal(store.get('conversation-overview-suggestions', 'run'), undefined);
  }
});

test('bounded context pages carry stable sources and revision, and changed originals invalidate submission', () => {
  const { service } = fixture();
  const entries = Array.from({ length: 45 }, (_, i) => entry(`Message ${i}`));
  const first = service.context('a', entries), second = service.context('a', entries, first.nextOffset);
  assert.equal(first.entries.length, 20);
  assert.equal(first.entries[0]!.sourceId, 's25');
  assert.equal(first.nextOffset, 20);
  assert.equal(second.entries[0]!.sourceId, 's5');
  assert.equal(second.revision, first.revision);
  const last = service.context('a', entries, second.nextOffset);
  assert.equal(last.entries.length, 5);
  assert.equal(last.nextOffset, undefined);
  assert.throws(() => service.suggest('run', 'a', [...entries.slice(0, -1), entry('Edited')], first.revision, update()), /context changed/);
  assert.equal(service.context('a', [entry('x'.repeat(7000))]).entries[0]!.truncated, true);
});

test('saved summaries survive restart and storage failures never report acceptance', () => {
  const { service, store } = fixture(), entries = [entry('Use an overlay.', 'run')];
  service.suggest('run', 'a', entries, service.context('a', entries).revision, update());
  const restarted = new WorkspaceOverviews(store);
  restarted.finish('run', 'a', entries, true);
  assert.equal(restarted.peek('a')!.title, 'Notification styling');
  const broken = new WorkspaceOverviews({ ...store, set() { throw new Error('SQLITE_FULL'); } });
  assert.throws(() => broken.suggest('run', 'a', entries, broken.context('a', entries).revision, update()), /SQLITE_FULL/);
  assert.equal(restarted.peek('a')!.title, 'Notification styling');
});

test('only scoped metadata tool calls are hidden from chat', () => {
  for (const name of ['get_summary_context', 'mcp__lucidity__update_summary', 'functions.mcp__lucidity__update_summary', 'lucidity.get_summary_context'])
    assert.equal(isSummaryMetadataEvent({ type: 'tool_call', name }), true);
  for (const name of ['mcp__other__update_summary', 'Shell', 'update_summary_extra'])
    assert.equal(isSummaryMetadataEvent({ type: 'tool_call', name }), false);
  assert.equal(isSummaryMetadataEvent({ type: 'delta', name: 'update_summary' }), false);
});
