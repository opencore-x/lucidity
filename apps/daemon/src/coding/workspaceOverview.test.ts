import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProviderRouter, type ExecutorRunInput, type ExecutorResult } from '@lucidity/runtime';
import { WorkspaceOverviews, type OverviewEntry } from './workspaceOverview.js';
import { overviewEntry } from './overviewSources.js';
import { ConversationOverviewSchema, ConversationOverviewStateSchema } from '@lucidity/shared';
import { RuntimeStore } from '../runtimeStore.js';

const content = { title: 'Worktree experience', summary: 'Started with Aurora; now improving archive feedback.',
  topics: [{ title: 'Aurora', summary: 'Added a creation variant.', decisions: [] },
    { title: 'Archive feedback', summary: 'Discussing toast placement.', decisions: ['Keep its height.'] }] };
function fixture(wrap: (generate: (input: ExecutorRunInput) => Promise<ExecutorResult>) =>
  (input: ExecutorRunInput) => Promise<ExecutorResult> = generate => generate) {
  const rows = new Map<string, unknown>();
  const store = { get: <T>(bucket: string, id: string) => rows.get(`${bucket}:${id}`) as T | undefined,
    set: (bucket: string, id: string, value: unknown) => { rows.set(`${bucket}:${id}`, value); },
    list: <T>(bucket: string) => [...rows].filter(([key]) => key.startsWith(`${bucket}:`)).map(([, value]) => value as T) };
  const calls: ExecutorRunInput[] = [];
  let response: string | undefined;
  const generate = wrap(async (input: ExecutorRunInput) => {
    calls.push(input);
    const { previous, conversation } = JSON.parse(input.userPrompt);
    const source = conversation.find((e: { role: string }) => e.role === 'user')?.sourceId ?? previous.topics[0].sources[0];
    return { text: response ?? JSON.stringify({ ...content, topics: content.topics.map((t, i) => ({ ...t,
      id: previous?.topics[i]?.id ?? null, mergedFrom: [], sources: [source],
      decisions: t.decisions.map(text => ({ text, sources: [source] })) })) }) };
  });
  let now = Date.parse('2026-11-13T00:00:00Z');
  const timers = new Map<symbol, { at: number; run: () => void }>();
  const clock = { now: () => now, schedule(run: () => void, delay: number) {
    const id = Symbol(); timers.set(id, { at: now + delay, run }); return () => { timers.delete(id); };
  } };
  const options = { settleMs: 0, clock };
  const service = new WorkspaceOverviews(store, generate, options);
  return { service, calls, store, generate, options, timers,
    advance(ms: number) { now += ms; for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.run(); } },
    respond: (text: string) => { response = text; } };

}
const entry = (text: string): OverviewEntry => overviewEntry({ conversationId: 'a', messageId: text, kind: 'prompt' }, 'user', text);

test('summaries fall back from Claude login, allowance and service failures, then return to Claude', async () => {
  for (const failure of ['Claude needs subscription authentication.', 'You have reached your usage limit.', '503 Service unavailable']) {
    let unavailable = true;
    const attempts: string[] = [];
    const f = fixture(generate => {
      const router = new ProviderRouter({
        claude: { name: 'claude', async run(input) {
          attempts.push('claude');
          assert.equal(input.model, 'haiku');
          if (unavailable) throw new Error(failure);
          return generate(input);
        } },
        codex: { name: 'codex', async run(input) {
          attempts.push('codex');
          assert.equal(input.model, undefined);
          assert.equal(input.resume, undefined);
          assert.equal(input.noTools, true);
          assert.equal(input.isolateContext, true);
          assert.ok(input.outputSchema);
          return generate(input);
        } },
      }, () => ({ provider: 'claude', model: 'haiku' }));
      return input => router.run(input);
    });
    const entries = [entry('Summarize this')];
    f.service.read('a', entries);
    await f.service.drain();
    assert.equal(f.service.read('a', entries).status, 'ready');
    assert.deepEqual(attempts, ['claude', 'codex']);
    unavailable = false;
    f.service.read('a', [...entries, entry('Continue')]);
    await f.service.drain();
    assert.deepEqual(attempts, ['claude', 'codex', 'claude']);
  }
});

test('both providers failing preserves the previous summary and stops automatic retries', async () => {
  let failing = false;
  let attempts = 0;
  const f = fixture(generate => {
    const executor = { name: 'fixture', async run(input: ExecutorRunInput) {
      attempts++;
      if (failing) throw new Error('You have reached your usage limit.');
      return generate(input);
    } };
    const router = new ProviderRouter({ claude: executor, codex: executor }, () => ({ provider: 'claude' }));
    return input => router.run(input);
  });
  const entries = [entry('Original')];
  f.service.read('a', entries);
  await f.service.drain();
  const saved = f.service.peek('a');
  failing = true;
  const next = [...entries, entry('New message')];
  f.service.read('a', next);
  await f.service.drain();
  assert.equal(f.service.read('a', next).status, 'error');
  assert.deepEqual(f.service.read('a', next).overview, saved);
  assert.equal(attempts, 3);
});

test('forgetting hides saved timelines and prevents regeneration from retained originals', async () => {
  const f = fixture(), entries = [entry('Private preference')];
  f.service.read('a', entries);
  await f.service.drain();
  assert.ok(f.service.peek('a'));
  f.store.set('memory-hidden-conversations', 'a', ['forgotten-memory']);
  assert.equal(f.service.peek('a'), undefined);
  assert.deepEqual(f.service.read('a', entries, true), { status: 'empty' });
  assert.equal(f.calls.length, 1);
});

test('empty conversations do not infer and repeated reads share one isolated generation', async () => {
  const f = fixture();
  assert.equal(f.service.read('a', []).status, 'empty');
  assert.equal(f.calls.length, 0);
  assert.equal(f.service.read('a', [entry('Add an Aurora')]).status, 'updating');
  f.service.read('a', [entry('Add an Aurora')]);
  await f.service.drain();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.noTools, true);
  assert.equal(f.calls[0]!.isolateContext, true);
  assert.equal(f.calls[0]!.resume, undefined);
  assert.equal(f.calls[0]!.outputSchema?.$schema, 'http://json-schema.org/draft-07/schema#');
  const saved = f.service.read('a', [entry('Add an Aurora')]);
  assert.equal(saved.status, 'ready');
  assert.equal(saved.overview?.title, content.title);
  const restarted = new WorkspaceOverviews(f.store, async () => { throw new Error('Should use saved data'); });
  assert.deepEqual(restarted.read('a', [entry('Add an Aurora')]), saved);
});

test('saved third-person overviews refresh once without requiring a new message', async () => {
  const f = fixture(), entries = [entry('I uploaded a PDF')];
  f.service.read('a', entries);
  await f.service.drain();
  const saved = f.store.get<Record<string, unknown>>('conversation-overviews', 'a')!;
  const old = { ...f.service.peek('a')!, summary: 'The user uploaded a PDF.' };
  f.store.set('conversation-overview-drafts', 'a', undefined);
  f.store.set('conversation-overviews', 'a', { ...saved, writingVersion: undefined,
    overview: old, failedFingerprint: saved.fingerprint });
  f.respond(JSON.stringify({ title: 'PDF uploads', summary: 'You uploaded a PDF.', topics: [
    { title: 'PDF uploads', summary: 'You uploaded a PDF.', id: null, mergedFrom: [], sources: ['s0'], decisions: [] },
  ] }));
  assert.deepEqual(f.service.read('a', entries), { status: 'updating', overview: old });
  f.service.read('a', entries);
  await f.service.drain();
  assert.equal(f.calls.length, 2);
  const ready = f.service.read('a', entries);
  assert.equal(ready.status, 'ready');
  assert.equal(ready.overview?.summary, 'You uploaded a PDF.');
  assert.match(f.calls[1]!.systemPrompt!, /Address the owner directly as "you" and "your"/);
  assert.match(f.calls[1]!.systemPrompt!, /do not attribute their actions or claims to the owner/);
  const restarted = new WorkspaceOverviews(f.store, async () => { throw new Error('Already refreshed'); });
  assert.deepEqual(restarted.read('a', entries), ready);
});

test('long histories are processed chronologically, then only new messages are sent', async () => {
  const f = fixture();
  const entries = Array.from({ length: 29 }, (_, i) => entry(`message ${i}`));
  f.service.read('a', entries);
  await f.service.drain();
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.calls.flatMap(c => JSON.parse(c.userPrompt).conversation).map(e => e.text), entries.map(e => e.text));
  assert.equal(JSON.parse(f.calls[1]!.userPrompt).previous.title, content.title);
  const next = [...entries, entry('Now work on the summary')];
  f.service.read('a', next);
  await f.service.drain();
  assert.equal(JSON.parse(f.calls[3]!.userPrompt).conversation[0].text, next.at(-1)?.text);
  assert.equal(f.service.read('a', next).status, 'ready');
});

test('bad output keeps the previous overview while Doctor retries after backoff', async () => {
  const f = fixture();
  const entries = [entry('Aurora')];
  f.service.read('a', entries);
  await f.service.drain();
  const saved = f.service.peek('a');
  f.respond('{"title":"Invented"}');
  const next = [...entries, entry('Keep the toast height')];
  f.service.read('a', next);
  await f.service.drain();
  assert.equal(f.service.read('a', next).status, 'error');
  assert.deepEqual(f.service.read('a', next).overview, saved);
  assert.equal(f.calls.length, 2);
  f.respond(JSON.stringify({ ...content, topics: [{ ...content.topics[0], id: saved!.topics[0]!.id, mergedFrom: [], sources: ['s1'], decisions: [] }] }));
  assert.equal(f.service.read('a', next, true).recovery?.phase, 'waiting');
  f.advance(15_000);
  await f.service.drain();
  assert.equal(f.service.read('a', next).status, 'ready');
});

test('replacement histories and other worktrees never inherit the old conversation', async () => {
  const f = fixture();
  f.service.read('a', [entry('Original')]);
  await f.service.drain();
  f.service.read('a', [entry('Replacement')]);
  f.service.read('b', [entry('Other worktree')]);
  await f.service.drain();
  for (const call of f.calls.slice(1)) assert.equal(JSON.parse(call.userPrompt).previous, null);
});

const generated = (sources: string[], decisions: Array<{ text: string; sources: string[] }> = []) => JSON.stringify({
  title: 'Architecture', summary: 'Keeping Lucidity and borrowing ideas.',
  topics: [{ id: null, mergedFrom: [], title: 'Architecture', summary: 'Keep Lucidity.', sources, decisions }],
});

test('decisions retain original user references, revisions and recorded dates', async () => {
  const f = fixture();
  const decision = overviewEntry({ conversationId: 'a', messageId: 'steering-1', requestId: 'run-1',
    kind: 'steering', recordedAt: '2026-10-29T00:00:00.000Z' }, 'user', 'Keep our codebase.');
  f.respond(generated(['s0', 's1'], [{ text: 'Keep the codebase.', sources: ['s1'] }]));
  const entries = [overviewEntry({ conversationId: 'a', messageId: 'run-1', kind: 'reply' }, 'assistant', 'We could migrate.'), decision];
  f.service.read('a', entries);
  await f.service.drain();
  const overview = f.service.peek('a')!;
  assert.equal(overview.sourceVersion, 1);
  assert.ok(overview.topics[0]!.id);
  assert.deepEqual(overview.topics[0]!.decisionSources, [[decision.source]]);
  assert.equal(overview.topics[0]!.firstRecordedAt, decision.source.recordedAt);
  assert.equal(ConversationOverviewSchema.safeParse(overview).success, true);
  assert.match(f.calls[0]!.systemPrompt!, /Decisions may cite only user messages/);
});

test('completion markers require separate evidence, survive incremental updates and can be reopened', async () => {
  const f = fixture();
  const request = entry('Add separators.');
  f.respond(generated(['s0'], [{ text: 'Add separators.', sources: ['s0'] }]));
  f.service.read('a', [request]); await f.service.drain();
  const original = f.service.peek('a')!.topics[0]!;
  assert.deepEqual(original.decisionCompletionSources, [[]], 'requests and older outputs do not become complete');
  const reply = overviewEntry({ conversationId: 'a', messageId: 'done', kind: 'reply' }, 'assistant', 'Added separators and checked the layout.', 'done');
  const update = (completionSources: string[]) => JSON.stringify({ title: null, summary: null, topics: [{
    id: original.id, mergedFrom: [], title: original.title, summary: original.summary, sources: ['s0'],
    decisions: [{ text: 'Add separators.', sources: ['s0'], completionSources }],
  }] });
  f.respond(update(['s1']));
  const entries = [request, reply];
  f.service.read('a', entries); await f.service.drain();
  const complete = f.service.peek('a')!.topics[0]!;
  assert.deepEqual(complete.decisionSources, [[request.source]]);
  assert.deepEqual(complete.decisionCompletionSources, [[reply.source]]);
  assert.match(f.calls.at(-1)!.systemPrompt!, /Never use a request alone as completion evidence/);
  assert.equal(JSON.parse(f.calls.at(-1)!.userPrompt).conversation.length, 1);
  f.respond(JSON.stringify({ title: null, summary: null, topics: [] }));
  entries.push(entry('Continue elsewhere.'));
  f.service.read('a', entries); await f.service.drain();
  assert.deepEqual(f.service.peek('a')!.topics[0], complete);
  assert.equal(f.service.read('a', entries).status, 'ready', 'an empty incremental topic list is valid');
  assert.deepEqual(JSON.parse(f.calls.at(-1)!.userPrompt).previous.topics[0].decisions[0].completionSources, ['s1']);
  entries.push(entry('The separators still need fixing.'));
  f.respond(update([]));
  f.service.read('a', entries); await f.service.drain();
  assert.deepEqual(f.service.peek('a')!.topics[0]!.decisionCompletionSources, [[]]);
  const confirmed = entry('I checked the separators, they work correctly now.');
  entries.push(confirmed);
  f.respond(update(['s4']));
  f.service.read('a', entries); await f.service.drain();
  assert.deepEqual(f.service.peek('a')!.topics[0]!.decisionCompletionSources, [[confirmed.source]]);
});

test('completion evidence rejects missing, future, failed and agent-request sources', async () => {
  for (const kind of ['missing', 'future', 'failed', 'agent-request']) {
    const f = fixture();
    const entries = [entry('Add separators.'), overviewEntry({ conversationId: 'a', messageId: 'report',
      kind: kind === 'agent-request' ? 'prompt' : 'reply' }, 'assistant', 'Do the work.', kind === 'failed' ? 'error' : 'done')];
    if (kind === 'future') entries.push(...Array.from({ length: 11 }, (_, i) => entry(`Later ${i}`)));
    const token = kind === 'missing' ? 's999' : kind === 'future' ? 's12' : 's1';
    f.respond(JSON.stringify({ title: 'Separators', summary: 'Adjusting separators.', topics: [{
      id: null, mergedFrom: [], title: 'Layout', summary: 'Adjusting separators.', sources: ['s0'],
      decisions: [{ text: 'Add separators.', sources: ['s0'], completionSources: [token] }],
    }] }));
    f.service.read('a', entries); await f.service.drain();
    assert.equal(f.service.read('a', entries).status, 'error');
    assert.equal(f.service.peek('a'), undefined);
  }
});

test('unknown references, assistant-only decisions and unsupplied future turns fail closed', async () => {
  for (const kind of ['invented', 'assistant', 'future']) {
    const f = fixture();
    const entries = kind === 'future' ? Array.from({ length: 13 }, (_, i) => entry(String(i))) :
      [overviewEntry({ conversationId: 'a', messageId: 'proposal', kind: 'reply' }, 'assistant', 'Consider migrating.')];
    const token = kind === 'invented' ? 's999' : kind === 'future' ? 's12' : 's0';
    f.respond(generated([token], kind === 'assistant' ? [{ text: 'Migrate.', sources: [token] }] : []));
    f.service.read('a', entries);
    await f.service.drain();
    assert.equal(f.service.read('a', entries).status, 'error');
    assert.equal(f.service.peek('a'), undefined);
  }
});

test('continuations and merges preserve identities and earlier decision evidence', async () => {
  const f = fixture();
  const entries = [entry('Original choice')];
  f.service.read('a', entries);
  await f.service.drain();
  const original = f.service.peek('a')!;
  const [first, second] = original.topics;
  f.respond(JSON.stringify({ ...content, topics: [{ id: first!.id, mergedFrom: [second!.id],
    title: 'Combined topic', summary: 'Two related topics.', sources: ['s0', 's1'],
    decisions: [{ text: 'Keep its height.', sources: ['s0'] }] }] }));
  f.service.read('a', [...entries, entry('Related refinement')]);
  await f.service.drain();
  const merged = f.service.peek('a')!.topics[0]!;
  assert.equal(merged.id, first!.id);
  assert.deepEqual(merged.mergedFrom, [second!.id]);
  assert.deepEqual(merged.decisionSources, [[entries[0]!.source]]);
});

test('legacy summaries remain readable during a provenance rebuild', async () => {
  const f = fixture();
  const old = { ...content, updatedAt: '2026-10-28T00:00:00.000Z' };
  assert.equal(ConversationOverviewSchema.safeParse(old).success, true);
  f.store.set('conversation-overviews', 'a', { overview: old, covered: 1, fingerprint: 'legacy' });
  assert.deepEqual(f.service.read('a', [entry('Recovered original')]).overview, old);
  await f.service.drain();
  assert.equal(JSON.parse(f.calls[0]!.userPrompt).previous, null);
  assert.equal(f.service.peek('a')!.sourceVersion, 1);
  assert.equal(f.service.peek('a')!.topics[0]!.firstRecordedAt, undefined);
});

test('a changed decision rebuilds from originals instead of carrying stale sources', async () => {
  const f = fixture();
  const old = entry('Keep the old choice');
  f.service.read('a', [old]);
  await f.service.drain();
  const replacement = overviewEntry({ conversationId: 'a', messageId: old.source.messageId, kind: 'prompt' }, 'user', 'Use the new choice');
  f.service.read('a', [replacement]);
  await f.service.drain();
  assert.equal(JSON.parse(f.calls[1]!.userPrompt).previous, null);
  assert.notEqual(replacement.source.revision, old.source.revision);
  assert.deepEqual(f.service.peek('a')!.topics[0]!.sources, [replacement.source]);
});

test('history rebuilds publish atomically and resume private checkpoints after failure', async () => {
  let attempts = 0;
  let release!: () => void;
  let entered!: () => void;
  const blocked = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = fixture(generate => async input => {
    attempts++;
    if (attempts === 2) { entered(); await gate; throw new Error('Temporary failure'); }
    return generate(input);
  });
  const old = { ...content, summary: 'Your current activity stays visible.', updatedAt: '2026-11-13T00:00:00Z' };
  f.store.set('conversation-overviews', 'a', { overview: old, covered: 0, fingerprint: '' });
  const entries = Array.from({ length: 13 }, (_, i) => entry(`atomic-${i}`));
  f.service.read('a', entries);
  await blocked;
  assert.deepEqual(f.service.peek('a'), old);
  assert.deepEqual(f.service.read('a', entries), { status: 'updating', overview: old });
  release(); await f.service.drain();
  assert.equal(f.service.read('a', entries).status, 'error');
  assert.deepEqual(f.service.read('a', entries).overview, old);
  f.advance(60_000);
  f.service.read('a', entries, true);
  await f.service.drain();
  assert.equal(f.service.read('a', entries).status, 'ready');
  assert.equal(attempts, 3, 'retry resumes the unfinished batch rather than rereading all history');
  assert.equal(JSON.parse(f.calls.at(-1)!.userPrompt).conversation.length, 1);
});

test('incremental updates retain earlier nodes and coalesce pending reads', async () => {
  const f = fixture(), entries = [entry('First topic')];
  f.service.read('a', entries); await f.service.drain();
  const before = f.service.peek('a')!;
  f.respond(JSON.stringify({ title: null, summary: null, topics: [{ id: null, mergedFrom: [], title: 'Next task',
    summary: 'You started another task.', sources: ['s2'], decisions: [] }] }));
  f.service.read('a', [...entries, entry('A new task')]);
  const latest = [...entries, entry('A new task'), entry('More details')];
  f.service.read('a', latest);
  await f.service.drain();
  const after = f.service.read('a', latest);
  assert.equal(after.status, 'ready');
  assert.equal(f.calls.length, 2);
  assert.equal(JSON.parse(f.calls[1]!.userPrompt).conversation.length, 2);
  assert.equal(after.overview!.title, before.title);
  assert.equal(after.overview!.summary, before.summary);
  assert.deepEqual(after.overview!.topics.slice(0, 2), before.topics);
  assert.equal(after.overview!.topics.at(-1)!.title, 'Next task');
  for (let i = 0; i < 10; i++) f.service.read('a', latest);
  await f.service.drain();
  assert.equal(f.calls.length, 2, 'unchanged reads and remounts do not spend tokens');
});

test('Doctor classifies malformed JSON/schema and grounding failures without persisting raw diagnostics', async () => {
  for (const [output, problem] of [
    ['SECRET invalid JSON', 'response_format'], ['{"title":"SECRET"}', 'response_format'],
    [generated(['SECRET nonexistent source']), 'source_validation'],
  ]) {
    const f = fixture(), entries = [entry('Safe request')];
    f.respond(output!);
    f.service.read('a', entries); await f.service.drain();
    const state = f.service.read('a', entries);
    assert.equal(state.recovery?.problem, problem);
    assert.equal(state.recovery?.phase, 'waiting');
    assert.equal(ConversationOverviewStateSchema.safeParse(state).success, true);
    assert.doesNotMatch(JSON.stringify(f.store.get('conversation-overviews', 'a')), /SECRET/);
    assert.equal(f.service.peek('a'), undefined);
  }
});

test('automatic recovery is timer-driven, bounded across reads, new content and restart', async () => {
  let attempts = 0;
  const f = fixture(() => async () => { attempts++; throw new Error('503 Service unavailable: SECRET'); });
  const entries = [entry('Original')];
  f.service.read('a', entries, false, { repoId: 'repo' }); await f.service.drain();
  const first = f.service.read('a', entries).recovery!;
  for (let i = 0; i < 20; i++) {
    assert.deepEqual(f.service.read('a', entries, true).recovery, first);
    f.service.peek('a');
  }
  assert.equal(attempts, 1);
  assert.equal(f.timers.size, 1);
  f.service.dispose();
  const restarted = new WorkspaceOverviews(f.store, f.generate, f.options);
  restarted.restore(() => ({ key: 'a', entries }));
  assert.deepEqual(restarted.read('a', entries).recovery, first);
  f.advance(14_999); await restarted.drain(); assert.equal(attempts, 1);
  f.advance(1); await restarted.drain(); assert.equal(attempts, 2);
  assert.equal(restarted.read('a', entries).recovery?.attempts, 2);
  entries.push(entry('New content cannot reset the budget'));
  f.advance(60_000); await restarted.drain(); assert.equal(attempts, 3);
  assert.equal(restarted.read('a', entries).recovery?.phase, 'paused');
  for (let i = 0; i < 20; i++) restarted.read('a', [...entries, entry(`More ${i}`)]);
  f.advance(3_600_000); await restarted.drain();
  assert.equal(attempts, 3);
  assert.equal(f.timers.size, 0);
  assert.doesNotMatch(JSON.stringify(f.store.get('conversation-overviews', 'a')), /SECRET/);
});

test('authentication and allowance pause without automatic inference; explicit retry is cooled down', async () => {
  for (const [message, problem, phase] of [['Unauthorized SECRET', 'provider_auth', 'needs_action'],
    ['usage limit SECRET', 'provider_limit', 'paused']]) {
    let fail = false, attempts = 0;
    const f = fixture(generate => async input => { attempts++; if (fail) throw new Error(message); return generate(input); });
    const entries = [entry('Original')];
    f.service.read('a', entries); await f.service.drain();
    const overview = f.service.peek('a');
    fail = true; entries.push(entry('New'));
    f.service.read('a', entries); await f.service.drain();
    assert.equal(f.service.read('a', entries).recovery?.problem, problem);
    assert.equal(f.service.read('a', entries).recovery?.phase, phase);
    assert.deepEqual(f.service.peek('a'), overview);
    for (let i = 0; i < 5; i++) f.service.read('a', entries, true);
    await f.service.drain(); assert.equal(attempts, 2);
    assert.equal(f.timers.size, 0);
    f.advance(60_000); fail = false;
    f.service.read('a', entries, true); f.service.read('a', entries, true);
    await f.service.drain();
    assert.equal(attempts, 3);
    assert.equal(f.service.read('a', entries).status, 'ready');
    assert.equal(f.service.read('a', entries).recovery, undefined);
  }
});

test('Doctor resumes the last valid private checkpoint and adds a safe correction hint', async () => {
  let attempt = 0;
  const f = fixture(generate => async input => ++attempt === 2 ? { text: 'bad JSON SECRET' } : generate(input));
  const entries = Array.from({ length: 25 }, (_, i) => entry(`message-${i}`));
  const old = { ...content, updatedAt: '2026-11-13T00:00:00Z' };
  f.store.set('conversation-overviews', 'a', { covered: 0, fingerprint: '', overview: old });
  f.service.read('a', entries); await f.service.drain();
  assert.deepEqual(f.service.peek('a'), old);
  assert.equal(f.store.get<{ covered: number }>('conversation-overview-drafts', 'a')?.covered, 12);
  f.advance(15_000); await f.service.drain();
  assert.equal(attempt, 4, 'initial two batches, then only the unfinished two');
  assert.deepEqual(f.calls.slice(1).flatMap(c => JSON.parse(c.userPrompt).conversation).map(e => e.text), entries.slice(12).map(e => e.text));
  assert.match(f.calls[1]!.systemPrompt!, /previous attempt failed JSON\/schema validation/);
  assert.doesNotMatch(f.calls[1]!.systemPrompt!, /SECRET/);
  assert.equal(f.service.read('a', entries).status, 'ready');
});

test('restart charges interrupted attempts and resumes independently of UI reads', async () => {
  const f = fixture();
  const entries = [entry('Original')];
  f.service.read('a', entries, false, { repoId: 'repo' }); await f.service.drain();
  const saved = f.store.get<Record<string, unknown>>('conversation-overviews', 'a')!;
  f.store.set('conversation-overviews', 'a', { ...saved, overview: undefined, fingerprint: '', covered: 0,
    failedFingerprint: saved.fingerprint, requestedCount: 1, running: { id: 'repair', attempts: 2, startedAt: f.options.clock.now() } });
  f.store.set('conversation-overview-drafts', 'a', undefined);
  f.service.dispose();
  const restarted = new WorkspaceOverviews(f.store, f.generate, f.options);
  restarted.restore(() => ({ key: 'a', entries }));
  assert.equal(f.store.get<{ recovery: { attempts: number } }>('conversation-overviews', 'a')?.recovery.attempts, 2);
  f.advance(60_000); await restarted.drain();
  assert.equal(f.calls.length, 2);
  assert.equal(restarted.read('a', entries).status, 'ready');
});

test('changed, cleared, forgotten and inaccessible histories cannot be automatically regenerated', async () => {
  for (const mode of ['changed', 'cleared', 'forgotten', 'inaccessible']) {
    const f = fixture(), original = [entry('Original')];
    let history: { key: string; entries: OverviewEntry[] } | undefined = { key: 'a', entries: original };
    f.service.restore(() => history);
    f.respond('bad JSON');
    f.service.read('a', original, false, { repoId: 'repo' }); await f.service.drain();
    if (mode === 'changed') history = { key: 'a', entries: [entry('Replacement')] };
    if (mode === 'cleared') history = { key: 'new-revision', entries: [entry('New chat')] };
    if (mode === 'forgotten') f.store.set('memory-hidden-conversations', 'a', true);
    if (mode === 'inaccessible') history = undefined;
    f.advance(15_000); await f.service.drain();
    assert.equal(f.calls.length, 1, mode);
    assert.equal(f.timers.size, 0, mode);
    if (mode === 'changed') assert.equal(f.service.read('a', history!.entries).recovery?.problem, 'history_changed');
  }
});

test('legacy untyped failures remain safe and unknown until an explicit retry', async () => {
  const f = fixture(), entries = [entry('Original')];
  f.service.read('a', entries); await f.service.drain();
  const saved = f.store.get<Record<string, unknown>>('conversation-overviews', 'a')!;
  f.store.set('conversation-overviews', 'a', { ...saved, fingerprint: '', failedFingerprint: saved.fingerprint, failedWritingVersion: 1 });
  f.store.set('conversation-overview-drafts', 'a', undefined);
  const state = f.service.read('a', entries);
  assert.equal(state.recovery?.problem, 'unknown');
  assert.equal(state.recovery?.phase, 'paused');
  assert.equal(f.timers.size, 0);
  assert.equal(f.calls.length, 1);
});

test('legacy failures recover from an intact checkpoint without guessing the old cause', async () => {
  const f = fixture(), entries = [entry('Original')];
  f.service.read('a', entries); await f.service.drain();
  const old = f.service.peek('a');
  entries.push(entry('Next'));
  f.respond('bad JSON');
  f.service.read('a', entries); await f.service.drain();
  const failed = f.store.get<Record<string, unknown>>('conversation-overviews', 'a')!;
  f.store.set('conversation-overviews', 'a', { ...failed, recovery: undefined, requestedCount: undefined });
  f.service.dispose();
  const restored = new WorkspaceOverviews(f.store, f.generate, f.options);
  assert.equal(restored.read('a', entries).recovery?.problem, 'unknown');
  assert.equal(restored.read('a', entries).recovery?.phase, 'waiting');
  assert.deepEqual(restored.peek('a'), old);
  f.respond(JSON.stringify({ title: null, summary: null, topics: [] }));
  f.advance(15_000); await restored.drain();
  assert.equal(restored.read('a', entries).status, 'ready');
  assert.equal(JSON.parse(f.calls.at(-1)!.userPrompt).conversation.length, 1);
});

test('failed durable reservations cannot spend tokens or schedule a retry loop', async () => {
  const f = fixture();
  let calls = 0;
  const service = new WorkspaceOverviews({ ...f.store, set() { throw new Error('SQLITE_FULL SECRET'); } },
    async () => { calls++; return { text: 'unused' }; }, f.options);
  service.read('a', [entry('Original')]);
  await assert.rejects(service.drain(), /SQLITE_FULL/);
  assert.equal(calls, 0);
  assert.equal(f.timers.size, 0);
});

test('shutdown cancels scheduled repairs and suppresses publishing an in-flight response', async () => {
  const controller = new AbortController();
  const f = fixture();
  let finish!: (result: ExecutorResult) => void;
  const service = new WorkspaceOverviews(f.store, () => new Promise(resolve => { finish = resolve; }), { ...f.options, signal: controller.signal });
  service.read('a', [entry('Original')]);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort(); finish({ text: generated(['s0']) }); await service.drain();
  assert.equal(service.peek('a'), undefined);
  assert.equal(f.timers.size, 0);
  assert.ok(f.store.get<{ running: unknown }>('conversation-overviews', 'a')?.running, 'restart reconciles the reserved attempt');
});

test('a reopened SQLite store restores repair deadlines and retained activity without UI polling', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'activity-doctor-'));
  const f = fixture(), path = join(directory, 'runtime.sqlite'), entries = [entry('Original')];
  let store = new RuntimeStore(path);
  let service = new WorkspaceOverviews(store, f.generate, f.options);
  try {
    service.read('a', entries, false, { repoId: 'repo' }); await service.drain();
    const original = service.peek('a');
    entries.push(entry('Next')); f.respond(generated(['invented']));
    service.read('a', entries, false, { repoId: 'repo' }); await service.drain();
    const recovery = service.read('a', entries).recovery;
    service.dispose(); store.close();
    store = new RuntimeStore(path);
    service = new WorkspaceOverviews(store, f.generate, f.options);
    service.restore(() => ({ key: 'a', entries }));
    assert.deepEqual(store.get<{ recovery: unknown }>('conversation-overviews', 'a')?.recovery, recovery);
    assert.deepEqual(service.peek('a'), original);
    f.respond(JSON.stringify({ title: null, summary: null, topics: [] }));
    f.advance(15_000); await service.drain();
    assert.equal(service.read('a', entries).status, 'ready');
    assert.match(f.calls.at(-1)!.systemPrompt!, /previous attempt failed source\/identity validation/);
    assert.equal(JSON.parse(f.calls.at(-1)!.userPrompt).conversation.length, 1);
  } finally { service.dispose(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});
