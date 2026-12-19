import assert from 'node:assert/strict';
import test from 'node:test';
import { uuidv7 } from 'uuidv7';
import { conversationView, mergeRun } from './conversation.js';
import { confirmedOrder, movableOrder, validateMove } from './queueOrder.js';

const [a, b, c] = [uuidv7(), uuidv7(), uuidv7()];
const waiting = (requestId: string, queuePosition: unknown, seq = 1) => ({
  requestId, prompt: 'Waiting', terminated: false, fileNames: ['proposal.pdf'],
  frames: [{ type: 'queue_state', state: 'queued', queuePosition, seq, paused: true }],
});
const queue = [a, b, c].map((id, queuePosition) => ({ id, text: id, queuePosition }));

test('newest waiting positions survive late history without changing the running turn or attachments', () => {
  const active = { ...waiting(a, undefined), frames: [{ type: 'queue_state', state: 'running', seq: 1 }] };
  const view = conversationView('work', [active, mergeRun(waiting(b, 1, 2), waiting(b, 0)), waiting(c, 0)]);
  assert.equal(view.activeId, a);
  assert.equal(view.queueManuallyPaused, true);
  assert.deepEqual(confirmedOrder(view.queue), [c, b]);
  assert.deepEqual(view.queue[1].fileNames, ['proposal.pdf']);
  assert.deepEqual(view.messages.map(message => message.id), [a + ':user', a + ':reply']);
});

test('legacy messages stay in order and a later unpositioned state invalidates a prior receipt', () => {
  for (const invalid of [undefined, -1, 1.1, '0', NaN]) {
    const view = conversationView('work', [mergeRun(waiting(a, 1), waiting(a, invalid, 2)), waiting(b, undefined)]);
    assert.deepEqual(view.queue.map(row => row.id), [a, b]);
    assert.equal(view.queue[0].queuePosition, undefined);
    assert.equal(confirmedOrder(view.queue), undefined);
  }
});

test('only a complete, confirmed set of waiting ids can be moved', () => {
  for (const patch of [{ pending: true }, { id: 'invalid' }, { id: a }, { queuePosition: 3 },
    { queuePosition: 0 }, { delivery: { id: b, transient: true, label: 'Sending…', retryable: false } }])
    assert.equal(confirmedOrder([queue[0], { ...queue[1], ...patch }]), undefined);
  const move = { targetId: c, expectedOrder: [a, b, c], beforeId: a };
  for (const patch of [{ expectedOrder: [a, b] }, { expectedOrder: [b, a, c] }, { targetId: uuidv7() },
    { beforeId: uuidv7() }, { beforeId: c }, { beforeId: undefined }])
    assert.throws(() => validateMove(queue, { ...move, ...patch }));
  assert.deepEqual(validateMove(queue, move), { move, result: [c, a, b] });
  assert.deepEqual(validateMove(queue, { targetId: a, expectedOrder: [a, b, c] }).result, [b, c, a]);
  assert.deepEqual(confirmedOrder(queue), [a, b, c]);
});

test('a linked reply can move around a human prompt without changing its identity or sender', () => {
  const agentHandoff = { sender: 'Lucidity', message: 'Another agent replied', continuationOf: c };
  const linked = { ...queue[0], agentHandoff };
  const rows = [linked, queue[1]];
  assert.deepEqual(movableOrder(rows), [a, b]);
  assert.deepEqual(validateMove(rows, { expectedOrder: [a, b], targetId: a }).result, [b, a]);
  assert.deepEqual(validateMove(rows, { expectedOrder: [a, b], targetId: b, beforeId: a }).result, [b, a]);
  assert.throws(() => validateMove(rows, { expectedOrder: [a, b], targetId: c }));
  assert.equal(rows[0], linked);
  assert.equal(linked.agentHandoff, agentHandoff);
  const team = [{ ...queue[0], agentHandoff: { sender: 'Reviewer', message: 'Check this', kind: 'team-request' as const } }, queue[1]];
  assert.deepEqual(confirmedOrder(team), [a, b]);
  assert.equal(movableOrder(team), undefined);
  assert.throws(() => validateMove(team, { expectedOrder: [a, b], targetId: a }));
});
