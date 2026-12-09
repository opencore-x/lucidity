import assert from 'node:assert/strict';
import test from 'node:test';
import { applyDecisionChange, revertDecisionChange, type DecisionTaskApi } from './decisionApply.js';
import type { DecisionChange } from './decisions.js';

const change: DecisionChange = { key: 'built/a', taskId: 'task-a', title: 'A', effect: 'complete_task', comment: 'Shipped.' };

function tasks(status: string, extra: { recurringFrequency?: string; comments?: string[] } = {}) {
  const calls: string[] = [], failures = new Set<string>();
  const state = { status, comments: [...(extra.comments ?? [])] };
  const call = (name: string) => {
    if (failures.delete(name)) throw new Error('Offline');
    calls.push(name);
  };
  const api: DecisionTaskApi = {
    get: async () => ({ status: state.status, recurringFrequency: extra.recurringFrequency }),
    complete: async (_id, next) => { call(next); state.status = next; },
    setStatus: async (_id, next) => { call(next); state.status = next; },
    comments: async () => state.comments.map(content => ({ content })),
    addComment: async (_id, content) => { call('comment'); state.comments.push(content); },
  };
  return { api, calls, failures, state };
}

test('the reason is saved before the task is completed, and only once', async () => {
  const f = tasks('pending');
  f.failures.add('completed');
  await assert.rejects(applyDecisionChange(change, f.api), /Offline/);
  assert.deepEqual(await applyDecisionChange(change, f.api), { before: 'pending' });
  assert.deepEqual(f.calls, ['comment', 'completed']);

  const failedComment = tasks('pending');
  failedComment.failures.add('comment');
  await assert.rejects(applyDecisionChange(change, failedComment.api), /Offline/);
  assert.equal(failedComment.state.status, 'pending');
});

test('a task finished elsewhere is not completed again, and a repeating one is refused', async () => {
  const done = tasks('completed', { comments: ['Shipped.'] });
  assert.deepEqual(await applyDecisionChange(change, done.api), { before: null });
  assert.deepEqual(done.calls, []);

  const repeating = tasks('pending', { recurringFrequency: 'weekly' });
  await assert.rejects(applyDecisionChange(change, repeating.api), /repeats/);
  assert.deepEqual(repeating.calls, []);
});

test('Undo returns a task to the status it had', async () => {
  const blocked = tasks('blocked');
  const result = await applyDecisionChange(change, blocked.api);
  assert.equal(await revertDecisionChange(change.taskId, result!.before!, blocked.api), true);
  assert.equal(blocked.state.status, 'blocked');
  assert.deepEqual(blocked.calls, ['comment', 'completed', 'pending', 'blocked']);

  const pending = tasks('completed');
  await revertDecisionChange(change.taskId, 'pending', pending.api);
  assert.deepEqual(pending.calls, ['pending']);
});

test('Undo leaves a task someone has moved on, and says when only part of it worked', async () => {
  const moved = tasks('in_progress');
  assert.equal(await revertDecisionChange(change.taskId, 'blocked', moved.api), true);
  assert.deepEqual(moved.calls, []);

  const partial = tasks('completed');
  partial.failures.add('deferred');
  await assert.rejects(revertDecisionChange(change.taskId, 'deferred', partial.api), /pending instead of deferred/);
  assert.equal(partial.state.status, 'pending');
});

test('an interrupted apply writes nothing further', async () => {
  const f = tasks('pending');
  assert.equal(await applyDecisionChange(change, f.api, () => true), undefined);
  assert.equal(await revertDecisionChange(change.taskId, 'pending', f.api, () => true), false);
  assert.deepEqual(f.calls, []);
});
