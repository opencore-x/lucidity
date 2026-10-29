import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorkerWorkspace, WorktreeOperation, WorkspaceSnapshot } from '@lucidity/shared';
import { reconcileWorktrees, worktreeActivity } from './worktree-sync';
import { workspaceLane } from './worktree-setup';
import { selectedWorktree, selectionKey } from './worktree-selection';

const worker: WorkerWorkspace = { workerId: 'w1', repoId: 'repo', title: 'Test worktree', brief: '', workspaceId: 'w1',
  conversationId: 'c1', state: 'ready', createdAt: '2026-10-29', updatedAt: '2026-10-29' };
const lane = { ...workspaceLane(worker), computerId: 'mac', messages: [{ id: 'm', role: 'user' as const, text: 'Archive this' }] };
const operation: WorktreeOperation = { id: 'op1', workerId: 'w1', repoId: 'repo', title: worker.title,
  action: 'archive', state: 'waiting', message: 'Waiting for work to finish', updatedAt: '2026-10-29' };
const snapshot = (workers: WorkerWorkspace[], operations: WorktreeOperation[] = []): WorkspaceSnapshot =>
  ({ workers, operations, scope: { repoIds: ['repo'], revision: 1 } });

test('external archive shows waiting, progress and one completion while preserving chat and clearing selection', () => {
  const waiting = reconcileWorktrees({ w1: lane }, snapshot([worker], [operation]), 'mac');
  assert.equal(waiting.notices[0]?.state, 'waiting');
  assert.match(worktreeActivity(waiting.workers.w1?.lifecycle)!, /waiting/);
  assert.equal(waiting.workers.w1?.messages.length, 2);
  const running = reconcileWorktrees(waiting.workers, snapshot([worker], [{ ...operation, state: 'running', message: 'Archiving worktree…' }]), 'mac');
  assert.equal(worktreeActivity(running.workers.w1?.lifecycle), 'Archiving worktree…');
  const doneSnapshot = snapshot([{ ...worker, state: 'archived' }], [{ ...operation, state: 'done', message: 'Worktree archived' }]);
  const done = reconcileWorktrees(running.workers, doneSnapshot, 'mac');
  assert.equal(done.notices[0]?.state, 'done');
  assert.equal(done.workers.w1?.messages.length, 2, 'one updated notice, no progress spam');
  assert.equal(done.workers.w1?.messages[0]?.text, 'Archive this');
  assert.equal(selectedWorktree({ [selectionKey('mac', 'repo')]: 'w1' }, done.workers, 'mac', 'repo'), null);
  assert.deepEqual(reconcileWorktrees(done.workers, doneSnapshot, 'mac').notices, []);
  const restored = reconcileWorktrees(done.workers, snapshot([worker], doneSnapshot.operations), 'mac');
  assert.deepEqual(restored.notices, [], 'old completed receipt does not announce archive after Undo');
  assert.equal(reconcileWorktrees(restored.workers, doneSnapshot, 'mac').notices[0]?.action, 'archive',
    'a later phone or merge archive still notifies with the previous tool receipt present');
});

test('full reconnect list prunes deleted registered worktrees only in its computer and repo scope', () => {
  const current = { w1: lane, otherComputer: { ...lane, workerId: 'otherComputer', computerId: 'other' },
    otherRepo: { ...lane, workerId: 'otherRepo', repoId: 'elsewhere' },
    local: { ...lane, workerId: 'local', registered: false, setupState: 'creating' as const } };
  const result = reconcileWorktrees(current, snapshot([]), 'mac');
  assert.deepEqual(Object.keys(result.workers), ['otherComputer', 'otherRepo', 'local']);
  assert.equal(result.notices[0]?.message, 'Worktree deleted');
  assert.equal(reconcileWorktrees(result.workers, snapshot([]), 'mac').notices.length, 0);
  assert.ok(reconcileWorktrees({ w1: lane }, { workers: [] }, 'mac').workers.w1, 'partial/legacy lists never prune');
});

test('blocked deletion keeps its archive and failure reason through reconnect without repeated notification', () => {
  const blocked = { ...operation, action: 'delete' as const, state: 'blocked' as const, message: 'Unmerged work preserved' };
  const result = reconcileWorktrees({ w1: lane }, snapshot([{ ...worker, state: 'archived' }], [blocked]), 'mac');
  assert.equal(result.workers.w1?.archived, true);
  assert.equal(result.notices[0]?.message, blocked.message);
  assert.equal(worktreeActivity(result.workers.w1?.lifecycle), undefined);
  assert.equal(reconcileWorktrees(result.workers, snapshot([{ ...worker, state: 'archived' }], [blocked]), 'mac').notices.length, 0);
  assert.equal(worktreeActivity({ ...operation, action: 'delete', state: 'running' }), 'Deleting worktree…');
});

test('an archive-on-merge update uses the same completion notification and never overwrites another computer', () => {
  const result = reconcileWorktrees({ w1: lane }, snapshot([{ ...worker, state: 'archived' }]), 'mac');
  assert.equal(result.notices[0]?.action, 'archive');
  assert.equal(reconcileWorktrees({ w1: lane }, snapshot([{ ...worker, state: 'archived' }]), 'other').workers.w1?.archived, false);
});


test('phone deletion after an earlier agent archive announces deletion, never an invalid Undo', () => {
  const archived = { ...lane, archived: true, lifecycle: { ...operation, state: 'done' as const } };
  const result = reconcileWorktrees({ w1: archived }, snapshot([], [archived.lifecycle]), 'mac');
  assert.deepEqual(result.workers, {});
  assert.equal(result.notices[0]?.action, 'delete');
});
