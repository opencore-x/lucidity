import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlanTask } from '@lucidity/shared';
import { interpretDayPlan, planningClauses, planningTaskNumbers } from './dayPlan.js';
import type { DecisionClient, DecisionResult } from './types.js';

function client(picks: Record<string, string>, confidence = 1): DecisionClient {
  return { async evaluate(request) {
    return { ok: true, model: 'fixture', elapsedMs: 1, answers: Object.fromEntries(Object.keys(request.questions).map((key) => [key,
      { type: 'choice', choice: picks[key] ?? 'none', confidence, probabilities: { [picks[key] ?? 'none']: 1 } },
    ])) } as unknown as DecisionResult<typeof request.questions>;
  } };
}
const task: PlanTask = { id: 'lucidity-37', title: 'Time blocking', projectName: 'Lucidity', projectKey: 'LUC',
  taskNumber: 37, occurrenceId: null, completed: false, canComplete: true };

test('free-flow clauses preserve decimal times and the context following a comma', () => {
  assert.deepEqual(planningClauses('Review the PR first. Then work on Lucidity task 37 and call Nitin at 9.30.'),
    ['Review the PR first', 'Then work on Lucidity task 37', 'call Nitin at 9.30']);
  assert.deepEqual(planningClauses('Call Nitin, about the birthday preparations.'), ['Call Nitin, about the birthday preparations']);
  assert.deepEqual(planningTaskNumbers('Lucidity hash 37 and ticket number 12; 2026'), [37, 12]);
});
test('review links an existing project task and proposes new words without mutations', async () => {
  const result = await interpretDayPlan(client({ item_0: 'task_0', item_1: 'new', focus: 'item_0' }),
    'Work on Lucidity task 37 first. I need to call Nitin.', [task]);
  assert.equal(result?.suggestions[0]?.task?.id, task.id);
  assert.equal(result?.suggestions[0]?.focus, true);
  assert.equal(result?.suggestions[1]?.title, 'Call Nitin');
  assert.equal(result?.suggestions[1]?.task, null);
});
test('bare, ambiguous and invented task numbers are left for manual selection', async () => {
  const other = { ...task, id: 'jaquar-37', projectName: 'Jaquar', projectKey: 'JAQ' };
  for (const words of ['Work on #37', 'Work on Lucidity #99']) {
    const result = await interpretDayPlan(client({ item_0: 'task_0' }), words, [task, other]);
    assert.deepEqual(result, { suggestions: [], unresolved: [words] });
  }
  const wrongProject = await interpretDayPlan(client({ item_0: 'task_1' }), 'Work on Lucidity #37', [task, other]);
  assert.equal(wrongProject?.suggestions.length, 0);
  const invented = await interpretDayPlan(client({ item_0: 'new' }), 'Work on #2345', []);
  assert.equal(invented?.suggestions.length, 0);
});
test('uncertain decisions preserve words and duplicate matches produce one entry', async () => {
  const uncertain = await interpretDayPlan(client({ item_0: 'new' }, 0.5), 'Call Nitin', []);
  assert.deepEqual(uncertain?.unresolved, ['Call Nitin']);
  const duplicate = await interpretDayPlan(client({ item_0: 'task_0', item_1: 'task_0' }), 'Lucidity #37. Work on Lucidity #37.', [task]);
  assert.equal(duplicate?.suggestions.length, 1);
});
test('a provider failure and oversized draft never silently create suggestions', async () => {
  const failed: DecisionClient = { async evaluate() { return { ok: false, reason: 'timeout', elapsedMs: 1 }; } };
  assert.equal(await interpretDayPlan(failed, 'Call Nitin', []), null);
  const words = Array.from({ length: 13 }, (_, i) => `Task ${i}`).join('\n');
  assert.deepEqual(await interpretDayPlan(failed, words, []), { suggestions: [], unresolved: [words] });
});
