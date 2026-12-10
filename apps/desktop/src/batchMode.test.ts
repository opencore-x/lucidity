import test from 'node:test';
import assert from 'node:assert/strict';
import { requestBatchMode, type BatchModeChoice } from '../renderer/batchMode';
import type { Snapshot, Workspace } from './protocol';
const workspace = (changes: Partial<Workspace> = {}) => ({ writable: true, canSend: true, canBatch: true, queue: [], queuePaused: false, ...changes }) as Workspace;
const snapshot = { version: 1, workspaces: [], approvals: [] } as Snapshot;
function recorder() {
  const calls: BatchModeChoice[] = [];
  return { calls, set: async (mode: BatchModeChoice) => { calls.push(mode); return snapshot; } };
}
test('batch changes go to the computer and never become chat messages', async () => {
  const r = recorder();
  assert.equal(await requestBatchMode(workspace({ hasActiveTurn: true, queue: [{ id: 'later', text: 'Next edit' }] }), 'on', r.set), snapshot);
  await requestBatchMode(workspace(), 'off', r.set);
  await requestBatchMode(workspace(), 'auto', r.set);
  assert.deepEqual(r.calls, ['on', 'off', 'auto']);
});
test('observers, interrupted chats and older computers cannot change batch mode', async () => {
  for (const [change, message] of [[{ writable: false }, /Reconnect/], [{ reviewRequestId: 'interrupted' }, /Reconnect/],
    [{ canBatch: false }, /Update Lucidity/]] as const) {
    const r = recorder();
    await assert.rejects(requestBatchMode(workspace(change), 'on', r.set), message);
    assert.deepEqual(r.calls, []);
  }
});
