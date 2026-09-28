import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretDailyPlan, type DayPlanningDependencies } from './day-plan-interpretation';
import type { DayPlanningExtraction } from '@lucidity/shared';
const text = 'My room is messy. I want to clean it up. And I want a haircut.';
const extraction: DayPlanningExtraction = { actions: [
  { words: 'My room is messy. I want to clean it up.', title: 'Clean my room', projectId: null, taskNumber: null, focus: false },
  { words: 'I want a haircut', title: 'Get a haircut', projectId: null, taskNumber: null, focus: false },
], questions: [] };
function fixture(overrides: Partial<DayPlanningDependencies> = {}) {
  const calls: string[] = [];
  const deps: DayPlanningDependencies = {
    check() {},
    async context() { calls.push('context'); return { phase: 'extract', projects: [] }; },
    async think(words, context) { calls.push(context.phase); assert.equal(words, text); return extraction; },
    async candidates(words, actions) { calls.push('candidates'); assert.equal(words, text); assert.deepEqual(actions, extraction);
      return { phase: 'match', actions: actions.actions, candidates: actions.actions.map((_, actionIndex) => ({ actionIndex, tasks: [] })) }; },
    async review(input) { calls.push('review'); return { suggestions: input.extraction.actions.map((action) => ({ ...action, task: null })), unresolved: [] }; },
    ...overrides,
  };
  return { calls, deps };
}
test('new actions use the whole transcript and avoid an unnecessary second model call', async () => {
  const { calls, deps } = fixture();
  const controller = new AbortController();
  Object.defineProperty(controller.signal, 'throwIfAborted', { value: undefined });
  const result = await interpretDailyPlan(text, deps, controller.signal);
  assert.deepEqual(calls, ['context', 'extract', 'candidates', 'review']);
  assert.deepEqual(result.suggestions.map((item) => item.title), ['Clean my room', 'Get a haircut']);
});
test('cancellation after thinking never publishes or reviews a partial result', async () => {
  const controller = new AbortController();
  const { deps, calls } = fixture({ async think() { controller.abort(); return extraction; } });
  await assert.rejects(interpretDailyPlan(text, deps, controller.signal), /stopped/);
  assert.deepEqual(calls, ['context']);
});
test('a stalled server request times out before invoking the model', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { deps, calls } = fixture({ context: (signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
  }) });
  const pending = interpretDailyPlan(text, deps, new AbortController().signal);
  t.mock.timers.tick(20_000);
  await assert.rejects(pending, /server took too long.*words are saved/);
  assert.deepEqual(calls, []);
});
test('offline, malformed model output and server validation failures remain errors', async () => {
  for (const overrides of [
    { check() { throw new Error('Computer offline'); } },
    { async think() { return { actions: [{ title: 'And' }] }; } },
    { async review() { throw new Error('Task access changed'); } },
  ]) {
    const { deps } = fixture(overrides);
    await assert.rejects(interpretDailyPlan(text, deps, new AbortController().signal));
  }
});
test('the second call sees per-action candidates; invented task IDs never reach review', async () => {
  const candidate = { id: '01900000-0000-7000-8000-000000000001', title: 'Clean my room', projectId: null, projectName: null, taskNumber: null };
  let reviewed = false;
  const { deps } = fixture({
    async candidates() { return { phase: 'match', actions: extraction.actions, candidates: [{ actionIndex: 0, tasks: [candidate] }] }; },
    async think(_, context) { return context.phase === 'extract' ? extraction : { matches: [
      { actionIndex: 0, taskId: '01900000-0000-7000-8000-000000000099', question: null },
      { actionIndex: 1, taskId: null, question: null },
    ] }; },
    async review() { reviewed = true; return { suggestions: [], unresolved: [] }; },
  });
  await assert.rejects(interpretDailyPlan(text, deps, new AbortController().signal), /verified/);
  assert.equal(reviewed, false);
});
