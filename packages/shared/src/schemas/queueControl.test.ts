import assert from 'node:assert/strict';
import test from 'node:test';
import { HarnessStreamEventSchema } from './harness.js';

const id = '019c3705-bee7-7d39-aed8-18bfd0344ae1';
test('queue state preserves positions and accepts older receipts without one', () => {
  const state = { type: 'queue_state', requestId: id, state: 'queued' };
  for (const frame of [state, { ...state, queuePosition: 0 }, { ...state, queuePosition: 99 }])
    assert.deepEqual(HarnessStreamEventSchema.parse(frame), frame);
  for (const queuePosition of [-1, 0.5, '1'])
    assert.equal(HarnessStreamEventSchema.safeParse({ ...state, queuePosition }).success, false);
});
