import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReviews, runVoiceReview, type VoiceReviewState } from './voiceReview.js';

const task = (id: string, title: string, heard: string, extra: Record<string, unknown> = {}) => ({
  id, title, dueDate: null, status: 'pending', createdAt: `2026-09-25T12:0${id.length}:00.000Z`,
  captureContext: { heard, readBy: 'jev' }, ...extra,
});

function fakes(tasks: unknown[], reply: string) {
  const requests: { endpoint: string; method: string; body?: unknown }[] = [];
  const api = {
    async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
      requests.push({ endpoint, method: options.method ?? 'GET', body: options.body ? JSON.parse(String(options.body)) : undefined });
      return (options.method ? {} : { tasks }) as T;
    },
  };
  const prompts: string[] = [];
  const executor = { async run(input: { userPrompt: string }) { prompts.push(input.userPrompt); return { text: reply, costUsd: 0.01 }; } };
  let saved: string | null = null;
  const state: VoiceReviewState = { load: () => saved, save: (s) => { saved = s; } };
  return { api, executor, state, requests, prompts, saved: () => saved };
}

test('wording is fixed with a comment saying what was heard; bigger changes are only proposed', async () => {
  const f = fakes(
    [
      task('a', "Let's create a new task call it by a new car", "let's create a new task call it by a new car"),
      task('bb', 'Go for a marathon run every sunday', 'go for a marathon run every sunday'),
      task('ccc', 'Water the plants', 'water the plants'),
    ],
    'Here you go: [{"id":"a","title":"Buy a new car"},{"id":"bb","title":"Go for a marathon run","proposal":"Repeat weekly on Sundays."},{"id":"ccc","title":"Water the plants"},{"id":"zzz","title":"Not shown"}]',
  );
  const result = await runVoiceReview({ ...f, now: () => new Date('2026-09-25T16:00:00Z') });

  const writes = f.requests.filter((r) => r.method !== 'GET');
  assert.deepEqual(writes.map((w) => `${w.method} ${w.endpoint}`), [
    'PATCH /api/tasks/a', 'POST /api/tasks/a/comments', 'PATCH /api/tasks/bb', 'POST /api/tasks/bb/comments',
  ]);
  assert.deepEqual(writes[0]!.body, { title: 'Buy a new car' });
  assert.equal((writes[1]!.body as { source: string }).source, 'claude');
  assert.match((writes[1]!.body as { content: string }).content, /You said: “let's create a new task call it by a new car”/);
  assert.match(result.text, /Reworded 2 of 3/);
  assert.match(result.text, /Suggestions, not applied:\n- \*\*Go for a marathon run\*\*: Repeat weekly on Sundays\./);
  assert.equal(f.saved(), '2026-09-25T12:03:00.001Z', 'resumes after the last task seen');
  assert.match(f.requests[0]!.endpoint, /spoken=true/);
});

test('an unreadable reply leaves the tasks for next time; nothing new costs no model call', async () => {
  const unreadable = fakes([task('a', 'Add milk', 'add milk')], 'Sorry, I cannot help with that.');
  const result = await runVoiceReview(unreadable);
  assert.match(result.text, /looked at again next time/);
  assert.equal(unreadable.saved(), null);
  assert.equal(unreadable.requests.filter((r) => r.method !== 'GET').length, 0);

  const quiet = fakes([task('a', 'Done already', 'done already', { status: 'completed' })], '[]');
  assert.equal((await runVoiceReview(quiet)).text, 'No new tasks made by voice.');
  assert.equal(quiet.prompts.length, 0);
  assert.equal(quiet.saved(), '2026-09-25T12:01:00.001Z');
});

test('only entries for tasks shown are kept, and titles are bounded', () => {
  const reviews = parseReviews(`[{"id":"a","title":"${'x'.repeat(200)}"},{"id":"b","title":"x"},{"title":"no id"}]`, new Set(['a']));
  assert.equal(reviews?.length, 1);
  assert.equal(reviews?.[0]?.title?.length, 120);
  assert.equal(parseReviews('not json', new Set()), null);
});
