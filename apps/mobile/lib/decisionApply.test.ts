import test from 'node:test';
import assert from 'node:assert/strict';
import type { DecisionChange } from '@lucidity/shared';
import { applyDecisions, undoApplied, type DecisionTaskApi } from './decisionApply';

const change = (n: number, comment?: string): DecisionChange => ({ key: `g/${n}`, taskId: `task-${n}`, title: `Task ${n}`, effect: 'complete_task', comment });

function fake(tasks: Record<string, { status: string; recurringFrequency?: string }>, broken = new Set<string>()) {
  const calls: string[] = [];
  const api: DecisionTaskApi = {
    get: async id => tasks[id]!,
    complete: async (id, state) => {
      if (broken.has(id)) throw new Error('Offline');
      tasks[id]!.status = state;
      calls.push(`${state}:${id}`);
    },
    comment: async (id, content, commentId) => void calls.push(`comment:${id}:${content}:${commentId}`),
  };
  return { api, calls };
}

test('each change stands alone, the reason is saved before closing, and finished tasks are not closed twice', async () => {
  const f = fake({ 'task-1': { status: 'pending' }, 'task-2': { status: 'completed' }, 'task-3': { status: 'pending', recurringFrequency: 'daily' },
    'task-4': { status: 'pending' } }, new Set(['task-4']));
  const result = await applyDecisions([change(1, 'Shipped.'), change(2), change(3), change(4)], f.api, item => `comment-${item.key}`);
  assert.deepEqual(result.applied, ['g/1', 'g/2']);
  assert.deepEqual(result.changed, ['g/1'], 'an already completed task is not ours to reopen');
  assert.match(result.failed['g/3']!, /repeats/);
  assert.equal(result.failed['g/4'], 'Offline');
  assert.deepEqual(f.calls, ['comment:task-1:Shipped.:comment-g/1', 'completed:task-1']);
});

test('undo reopens only what is passed and reports what it could not', async () => {
  const f = fake({ 'task-1': { status: 'completed' }, 'task-4': { status: 'completed' } }, new Set(['task-4']));
  const result = await undoApplied([change(1), change(4)], f.api);
  assert.deepEqual(result.reopened, ['g/1']);
  assert.deepEqual(Object.keys(result.failed), ['g/4']);
});
