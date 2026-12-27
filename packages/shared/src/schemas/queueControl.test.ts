import assert from 'node:assert/strict';
import test from 'node:test';
import { ControlResponseSchema, HarnessRequestSchema, HarnessStreamEventSchema } from './harness.js';

const id = '019c3705-bee7-7d39-aed8-18bfd0344ae1';
test('the relay preserves complete human reorder commands and rejects malformed moves', () => {
  const targetId = '019c3705-bee7-7d39-aed8-18bfd0344ae2';
  const beforeId = '019c3705-bee7-7d39-aed8-18bfd0344ae3';
  const move = { id, kind: 'queue-control', action: 'reorder', targetId, expectedOrder: [beforeId, targetId] };
  for (const input of [move, { ...move, beforeId }])
    assert.deepEqual(HarnessRequestSchema.parse(input), { ...input, senderKind: 'human' });
  for (const patch of [
    { expectedOrder: undefined }, { expectedOrder: [] }, { expectedOrder: [targetId] },
    { expectedOrder: [targetId, targetId] }, { expectedOrder: [id, beforeId] }, { expectedOrder: ['bad', targetId] },
    { expectedOrder: Array.from({ length: 101 }, (_, i) => '019c3705-bee7-7d39-aed8-' + String(i).padStart(12, '0')), targetId: '019c3705-bee7-7d39-aed8-000000000000' },
    { beforeId: targetId }, { beforeId: id }, { action: 'pause' }, { senderKind: 'agent' }, { activeId: id },
  ]) assert.equal(HarnessRequestSchema.safeParse({ ...move, ...patch }).success, false);
});

test('running queue state and control responses preserve structured steering denials', () => {
  const frame = { type: 'queue_state', requestId: id, state: 'running', steeringBlocked: 'linked-reply' };
  assert.deepEqual(HarnessStreamEventSchema.parse(frame), frame);
  const denied = { kind: 'control', requestId: id, accepted: false };
  for (const response of [denied, { ...denied, queueSteerUnavailable: 'linked-reply' },
    { ...denied, queueSteerUnavailable: 'turn-changed' }])
    assert.deepEqual(ControlResponseSchema.parse(response), response);
});

test('queue state preserves positions and accepts older receipts without one', () => {
  const state = { type: 'queue_state', requestId: id, state: 'queued' };
  for (const frame of [state, { ...state, queuePosition: 0 }, { ...state, queuePosition: 99, separateTurn: 'scheduled-task' }])
    assert.deepEqual(HarnessStreamEventSchema.parse(frame), frame);
  assert.equal(HarnessStreamEventSchema.safeParse({ ...state, steeringBlocked: 'scheduled-task' }).success, false);
  const newer = HarnessStreamEventSchema.parse({ ...state, queuePosition: 2, separateTurn: 'a-newer-reason' });
  assert.ok(newer.type === 'queue_state' && newer.queuePosition === 2 && newer.separateTurn === undefined);
  for (const queuePosition of [-1, 0.5, '1'])
    assert.equal(HarnessStreamEventSchema.safeParse({ ...state, queuePosition }).success, false);
});
