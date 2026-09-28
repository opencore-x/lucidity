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

test('corrected speech replaces previous suggestions while retaining selected tasks and edited titles', () => {
  let n = 10;
  const newId = () => `01900000-0000-7000-8000-0000000000${n++}`;
  const manual = addDraftTask(beginPlanDraft(null), task);
  const first = reviewPlanDraft(manual, { suggestions: [{ title: 'Call Nitin', words: 'Call Nitin', task: null, focus: false }], unresolved: [] }, newId);
  const second = reviewPlanDraft(first, { suggestions: [{ title: 'Get a haircut', words: 'haircut', task: null, focus: false }], unresolved: [] }, newId);
  assert.equal(second.items.length, 2);
  assert.equal(second.items[0]?.task?.id, task.id);
  assert.ok(!JSON.stringify(second).includes('Call Nitin'));
  second.items[1]!.source = 'manual';
  const third = reviewPlanDraft(second, { suggestions: [], unresolved: [] }, newId);
  assert.equal(third.items.length, 2);
});
test('retrying the legacy broken review removes isolated speech filler', () => {
  const legacy = { ...beginPlanDraft(null), text: 'And\nI want a haircut',
    items: [{ input: { kind: 'new' as const, taskId: id, title: 'And', focus: false }, task: null }] };
  const repaired = reviewPlanDraft(legacy, { suggestions: [{ title: 'Get a haircut', words: 'I want a haircut', task: null, focus: false }], unresolved: [] }, () => id);
  assert.equal(repaired.items.length, 1);
  assert.equal(repaired.items[0]?.input.kind === 'new' && repaired.items[0].input.title, 'Get a haircut');
});
