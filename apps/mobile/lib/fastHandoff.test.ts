import assert from 'node:assert/strict';
import test from 'node:test';
import { agentOutcome, handoffContext, shouldAutoHandoff, type FastHandoff } from './fastHandoff';

test('the trial only transfers explicit reasoning requests, once the interaction is active', () => {
  assert.equal(shouldAutoHandoff(true, true, 'act', 'lucid'), true);
  for (const kind of ['clarify', 'unclear', 'delete', 'list', undefined]) {
    assert.equal(shouldAutoHandoff(true, true, 'act', kind), false);
  }
  assert.equal(shouldAutoHandoff(false, true, 'act', 'lucid'), false);
  assert.equal(shouldAutoHandoff(true, false, 'act', 'lucid'), false);
  assert.equal(shouldAutoHandoff(true, true, 'ask', 'lucid'), false);
});

test('the agent receives completed actions separately from the remaining request', () => {
  const handoff: FastHandoff = {
    eventId: 'e1', turnId: 't1', original: 'Add a trip task and research hotels',
    remaining: ['research hotels'], completed: [{ reply: 'Created Trip', target: { kind: 'task', id: 'trip-id' } }],
    context: { sheetTaskId: 'trip-id', sheetTaskTitle: 'Trip' }, screen: 'project', startedAt: 42,
  };
  const text = handoffContext(handoff);
  const payload = JSON.parse(text.split('\n').at(-1)!);
  assert.deepEqual(payload.remainingRequest, ['research hotels']);
  assert.equal(payload.completedActions[0].target.id, 'trip-id');
  assert.equal(payload.context.sheetTaskId, 'trip-id');
  assert.match(text, /do not repeat them/);
  assert.equal(handoff.completed.length, 1);
});

test('reconnecting, queued and cancelled replies are never recorded as answered', () => {
  for (const state of [undefined, 'sending', 'queued', 'streaming', 'interrupted']) assert.equal(agentOutcome(state), undefined);
  assert.equal(agentOutcome('cancelled'), 'cancelled');
  assert.equal(agentOutcome('incomplete'), 'incomplete');
  assert.equal(agentOutcome('error'), 'failed');
  assert.equal(agentOutcome('done'), 'answered');
});
