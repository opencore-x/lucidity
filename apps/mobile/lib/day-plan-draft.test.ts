import test from 'node:test';
import assert from 'node:assert/strict';
import { addDraftTask, beginPlanDraft, preparePlanSave, reviewPlanDraft } from './day-plan-draft';

const id = '01900000-0000-7000-8000-000000000001';
const task = { id, title: 'Birthday', projectName: null, projectKey: null, taskNumber: null,
  occurrenceId: '01900000-0000-7000-8000-000000000002', completed: false, canComplete: true };

test('retrying a saved request retains its idempotency key and newly created task ids', () => {
  const draft = reviewPlanDraft(beginPlanDraft(null), { suggestions: [{ title: 'Call Nitin', words: 'Call Nitin', task: null, focus: true }], unresolved: [] }, () => id);
  const request = preparePlanSave(draft, 'Asia/Kolkata', () => id);
  const retry = preparePlanSave({ ...draft, pendingSave: request }, 'UTC', () => { throw new Error('must reuse'); });
  assert.strictEqual(retry, request);
  assert.equal(retry.items[0]?.taskId, id);
});
test('adding a recurring task twice keeps the selected occurrence only once', () => {
  const draft = addDraftTask(addDraftTask(beginPlanDraft(null), task), task);
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0]?.input.kind === 'task' && draft.items[0].input.occurrenceId, task.occurrenceId);
});
test('re-reviewing speech keeps manual choices and allows only one focus', () => {
  const draft = addDraftTask(beginPlanDraft(null), task);
  draft.items[0]!.input.focus = true;
  const result = reviewPlanDraft(draft, { suggestions: [{ title: task.title, words: 'Birthday', task, focus: false },
    { title: 'Call Nitin', words: 'Call Nitin', task: null, focus: true }], unresolved: ['Work on #37'] }, () => id);
  assert.equal(result.items.length, 2);
  assert.equal(result.items.filter((item) => item.input.focus).length, 1);
  assert.deepEqual(result.unresolved, ['Work on #37']);
});
