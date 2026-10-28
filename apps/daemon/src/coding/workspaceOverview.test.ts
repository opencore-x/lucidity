import test from 'node:test';
import assert from 'node:assert/strict';
import type { ExecutorRunInput } from '@lucidity/runtime';
import { WorkspaceOverviews, type OverviewEntry } from './workspaceOverview.js';

const content = { title: 'Worktree experience', summary: 'Started with Aurora; now improving archive feedback.',
  topics: [{ title: 'Aurora', summary: 'Added a creation variant.', decisions: [] },
    { title: 'Archive feedback', summary: 'Discussing toast placement.', decisions: ['Keep its height.'] }] };
function fixture() {
  const rows = new Map<string, unknown>();
  const store = { get: <T>(bucket: string, id: string) => rows.get(`${bucket}:${id}`) as T | undefined,
    set: (bucket: string, id: string, value: unknown) => { rows.set(`${bucket}:${id}`, value); } };
  const calls: ExecutorRunInput[] = [];
  let response = JSON.stringify(content);
  const service = new WorkspaceOverviews(store, async input => { calls.push(input); return { text: response }; });
  return { service, calls, store, respond: (text: string) => { response = text; } };
}
const entry = (text: string): OverviewEntry => ({ role: 'user', text });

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

test('long histories are processed chronologically, then only new messages are sent', async () => {
  const f = fixture();
  const entries = Array.from({ length: 29 }, (_, i) => entry(`message ${i}`));
  f.service.read('a', entries);
  await f.service.drain();
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.calls.flatMap(c => JSON.parse(c.userPrompt).conversation), entries);
  assert.equal(JSON.parse(f.calls[1]!.userPrompt).previous.title, content.title);
  const next = [...entries, entry('Now work on the summary')];
  f.service.read('a', next);
  await f.service.drain();
  assert.deepEqual(JSON.parse(f.calls[3]!.userPrompt).conversation, [next.at(-1)]);
  assert.equal(f.service.read('a', next).status, 'ready');
});

test('bad output keeps the previous overview and requires retry or new conversation content', async () => {
  const f = fixture();
  const entries = [entry('Aurora')];
  f.service.read('a', entries);
  await f.service.drain();
  const saved = f.service.peek('a');
  f.respond('{"title":"Invented"}');
  const next = [...entries, entry('Keep the toast height')];
  f.service.read('a', next);
  await f.service.drain();
  assert.deepEqual(f.service.read('a', next), { status: 'error', overview: saved });
  assert.equal(f.calls.length, 2);
  f.respond(JSON.stringify(content));
  assert.equal(f.service.read('a', next, true).status, 'updating');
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
