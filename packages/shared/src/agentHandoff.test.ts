import test from 'node:test';
import assert from 'node:assert/strict';
import { agentHandoffStatus } from './agentMessages.js';

test('handoff statuses distinguish replies, failures, holds and unknown state', () => {
  assert.equal(agentHandoffStatus('queued'), 'Queued');
  assert.equal(agentHandoffStatus('queued', true), 'Held');
  for (const state of ['running', 'streaming']) assert.equal(agentHandoffStatus(state), 'Running');
  assert.equal(agentHandoffStatus('done', true), 'Replied');
  for (const state of ['failed', 'error']) assert.equal(agentHandoffStatus(state), 'Failed');
  assert.equal(agentHandoffStatus('cancelled'), 'Stopped');
  assert.equal(agentHandoffStatus('interrupted'), 'Reconnecting');
  assert.equal(agentHandoffStatus('incomplete'), 'Interrupted');
  assert.equal(agentHandoffStatus(), 'Status unavailable');
});
