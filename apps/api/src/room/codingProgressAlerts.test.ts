import test from 'node:test';
import assert from 'node:assert/strict';
import { CodingProgressAlerts } from './codingProgressAlerts.js';
const requestId = '00000000-0000-7000-8000-000000000001';
const frame = { type: 'coding_progress', requestId, repoId: 'repo', notify: true,
  progress: { state: 'needs_input', detail: 'Unknown', checkedAt: 100_000, lastActivityAt: 0 } };

test('only fresh actionable notices notify, once per account, computer and quiet episode', async () => {
  const sent: unknown[] = [];
  const alerts = new CodingProgressAlerts(async a => { sent.push(a); }, () => 100_000);
  for (const state of ['checking', 'working', 'uncertain', 'invalid'])
    await alerts.receive('a', 'mac', { ...frame, progress: { ...frame.progress, state } });
  await alerts.receive('a', 'mac', { ...frame, notify: false });
  await alerts.receive('a', 'mac', { ...frame, progress: { ...frame.progress, checkedAt: -1 } });
  assert.equal(sent.length, 0);
  await Promise.all([alerts.receive('a', 'mac', frame), alerts.receive('a', 'mac', frame)]);
  assert.deepEqual(sent, [{ accountId: 'a', computerId: 'mac', requestId, repoId: 'repo', workerId: undefined }]);
  await alerts.receive('b', 'mac', frame);
  assert.equal(sent.length, 2);
});

test('old replay is silent and push failure does not reject the chat event', async () => {
  let calls = 0;
  const alerts = new CodingProgressAlerts(async () => { calls++; throw new Error('offline'); }, () => 300_001);
  await alerts.receive('a', 'mac', frame);
  assert.equal(calls, 0);
  await alerts.receive('a', 'mac', { ...frame, progress: { ...frame.progress, checkedAt: 300_001 } });
  assert.equal(calls, 1);
});
