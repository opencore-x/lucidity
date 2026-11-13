import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileWorkspaceRows, WORKSPACE_MOTION_MS } from '../renderer/useWorkspaceMotion';
import type { Workspace } from './protocol';

const workspace = (id: string) => ({ id, name: id } as Workspace);
test('workspace motion survives snapshots and cancels an exit when the row returns', () => {
  const a = workspace('a'), b = workspace('b');
  const entered = reconcileWorkspaceRows([{ workspace: a }], [a, b], 100);
  assert.equal(entered[1].phase, 'enter');
  assert.equal(entered[1].until, 100 + WORKSPACE_MOTION_MS);
  const refreshed = reconcileWorkspaceRows(entered, [a, { ...b, name: 'Updated' }], 200);
  assert.equal(refreshed[1].until, entered[1].until, 'ordinary updates do not restart the animation');
  const removed = reconcileWorkspaceRows(refreshed, [a], 300);
  assert.equal(removed[1].phase, 'exit');
  assert.equal(removed[1].until, 300 + WORKSPACE_MOTION_MS);
  assert.equal(reconcileWorkspaceRows(removed, [a], 400)[1].until, removed[1].until);
  assert.equal(reconcileWorkspaceRows(removed, [a, b], 400)[1].phase, undefined);
});
