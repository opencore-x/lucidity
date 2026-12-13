import test from 'node:test';
import assert from 'node:assert/strict';
import { agentMessageMeta, agentMessageTime, relativeMessageTime } from './agentMessagePresentation';

const requestId = '01900000-0000-7000-8000-000000000007';
test('handoff times use durable UUID creation time and match desktop wording', () => {
  const at = agentMessageTime(requestId)!;
  assert.equal(at, parseInt('019000000000', 16));
  for (const id of [undefined, 'legacy', 'u-123', '01900000-0000-4000-8000-000000000007']) assert.equal(agentMessageTime(id), undefined);
  for (const [minutes, expected] of [[-1, 'Just now'], [0, 'Just now'], [1, '1 min ago'], [59, '59 min ago'], [60, '1 hr ago'], [420, '7 hr ago'], [1440, '1 day ago'], [2880, '2 days ago']] as const)
    assert.equal(relativeMessageTime(at, at + minutes * 60_000), expected);
});
test('metadata retains source and approval or continuation context without inventing a time', () => {
  const handoff = { sender: 'First-time setup and login', message: 'Review this' };
  assert.equal(agentMessageMeta(handoff, 0, 7 * 3600_000), 'Agent · First-time setup and login · 7 hr ago');
  assert.equal(agentMessageMeta({ ...handoff, kind: 'team-request' }, undefined, 0), 'Agent · First-time setup and login · Approved by you');
  assert.equal(agentMessageMeta({ ...handoff, continuationOf: requestId }, undefined, 0), 'Linked continuation · First-time setup and login');
});
