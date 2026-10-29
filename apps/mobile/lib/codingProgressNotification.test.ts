import test from 'node:test';
import assert from 'node:assert/strict';
import { codingNotificationTarget, viewCodingConversation, viewingCodingNotification } from './codingProgressNotification';
const id = '01900000-0000-7000-8000-000000000001';
const target = { kind: 'coding-progress', accountId: id, computerId: id, requestId: id, repoId: 'repo' };
test('notification targets are validated against the current account', () => {
  assert.deepEqual(codingNotificationTarget(target, id), target);
  assert.equal(codingNotificationTarget(target, 'other'), undefined);
  assert.equal(codingNotificationTarget({ ...target, requestId: 'invalid' }, id), undefined);
});
test('only the viewed conversation suppresses a foreground alert', () => {
  const leave = viewCodingConversation({ computerId: id, repoId: 'repo' });
  assert.equal(viewingCodingNotification(target), true);
  assert.equal(viewingCodingNotification({ ...target, workerId: id }), false);
  assert.equal(viewingCodingNotification({ ...target, computerId: '01900000-0000-7000-8000-000000000002' }), false);
  leave();
  assert.equal(viewingCodingNotification(target), false);
});
