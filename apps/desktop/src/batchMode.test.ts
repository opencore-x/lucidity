import test from 'node:test';
import assert from 'node:assert/strict';
import { BATCH_ON, BATCH_OFF, requestBatchMode } from '../renderer/batchMode';
import type { Snapshot, Workspace } from './protocol';
const workspace = (changes: Partial<Workspace> = {}) => ({ writable: true, canSend: true, queueStatusAvailable: true, queue: [], queuePaused: false, ...changes }) as Workspace;
const snapshot = { version: 1, workspaces: [], approvals: [] } as Snapshot;
function actions() {
  const calls: { method: string; text: string }[] = [];
  return { calls,
    async send(text: string) { calls.push({ method: 'send', text }); return snapshot; },
    async steer(text: string) { calls.push({ method: 'steer', text }); return snapshot; },
  };
}
test('enabling steers the running turn immediately, preserving queued edits', async () => {
  const a = actions();
  assert.equal(await requestBatchMode(workspace({ hasActiveTurn: true, canSteerQueued: true, queue: [{ id: 'later', text: 'Next edit' }] }), true, a), snapshot);
  assert.deepEqual(a.calls, [{ method: 'steer', text: BATCH_ON }]);
});
test('ending a batch queues validation after pending edits, never steers it into current work', async () => {
  const a = actions();
  await requestBatchMode(workspace({ hasActiveTurn: true, canSteerQueued: true, queue: [{ id: 'later', text: 'Next edit' }] }), false, a);
  assert.deepEqual(a.calls, [{ method: 'send', text: BATCH_OFF }]);
});
test('idle batch changes are durable conversation messages', async () => {
  const a = actions();
  await requestBatchMode(workspace(), true, a);
  await requestBatchMode(workspace(), false, a);
  assert.deepEqual(a.calls, [{ method: 'send', text: BATCH_ON }, { method: 'send', text: BATCH_OFF }]);
});
test('observers and disconnected or interrupted chats cannot change batch mode', async () => {
  for (const change of [{ writable: false }, { canSend: false }, { queuePaused: true }, { reviewRequestId: 'interrupted' }]) {
    const a = actions();
    await assert.rejects(requestBatchMode(workspace(change), true, a), /Reconnect/);
    assert.deepEqual(a.calls, []);
  }
});
test('unsupported steering and queues waiting to start cannot silently defer activation', async () => {
  for (const change of [{ hasActiveTurn: true, canSteerQueued: false }, { queue: [{ id: 'pending', text: 'Edit' }] }]) {
    const a = actions();
    await assert.rejects(requestBatchMode(workspace(change), true, a), /Wait/);
    assert.deepEqual(a.calls, []);
  }
});
test('a rejected instruction cannot acknowledge the workflow change', async () => {
  const a = actions(); a.steer = async () => { throw new Error('Turn already finished'); };
  await assert.rejects(requestBatchMode(workspace({ hasActiveTurn: true, canSteerQueued: true }), true, a), /already finished/);
  assert.deepEqual(a.calls, []);
});

test('older computers cannot enable queue-based batching but can end a saved batch', async () => {
  const a = actions(), old = workspace({ queueStatusAvailable: false });
  await assert.rejects(requestBatchMode(old, true, a), /Update Lucidity/);
  assert.deepEqual(a.calls, []);
  await requestBatchMode(old, false, a);
  assert.deepEqual(a.calls, [{ method: 'send', text: BATCH_OFF }]);
});
