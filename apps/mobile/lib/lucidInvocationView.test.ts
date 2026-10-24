import test from 'node:test';
import assert from 'node:assert/strict';
import type { LucidInvocation } from '@lucidity/shared';
import { hasActiveLucid, lucidInvocationView } from './lucidInvocationView';

const run = {
  invokerId: 'alice',
  replyId: 'answer',
  status: 'running',
  detail: 'Working',
  source: { kind: 'comment', taskId: 'task', commentId: 'request' },
} as LucidInvocation;
test('only the invoking account can stop active work; terminal runs cannot be stopped', () => {
  assert.equal(lucidInvocationView(run, 'request', 'alice').canStop, true);
  assert.equal(lucidInvocationView(run, 'request', 'bob').canStop, false);
  assert.equal(lucidInvocationView(run, 'request', null).canStop, false);
  for (const status of [
    'completed',
    'stopped',
    'failed',
    'invalidated',
  ] as const)
    assert.equal(
      lucidInvocationView({ ...run, status }, 'request', 'alice').canStop,
      false,
    );
});
test('comments and DMs link to the exact original request and the completed reply', () => {
  for (const source of [
    run.source,
    { kind: 'message' as const, conversationId: 'chat', messageId: 'request' },
  ]) {
    const pending = { ...run, source };
    assert.equal(lucidInvocationView(pending, 'request', null).link, null);
    assert.deepEqual(
      lucidInvocationView({ ...pending, status: 'completed' }, 'request', null)
        .link,
      { id: 'answer', label: 'View Lucid reply' },
    );
    assert.deepEqual(lucidInvocationView(pending, 'answer', null).link, {
      id: 'request',
      label: 'View request',
    });
  }
});
test('only pending or running invocations request frequent refreshes', () => {
  assert.equal(hasActiveLucid(), false);
  assert.equal(hasActiveLucid([{}]), false);
  assert.equal(hasActiveLucid([{ lucidInvocation: run }]), true);
  assert.equal(
    hasActiveLucid([{ lucidInvocation: { ...run, status: 'completed' } }]),
    false,
  );
});

test('repository controls belong to the invoker and Code completion has no shared reply link', () => {
  const code = {
    ...run,
    routingState: 'code' as const,
    status: 'completed' as const,
  };
  assert.equal(lucidInvocationView(code, 'request', 'alice').canRoute, true);
  assert.equal(lucidInvocationView(code, 'request', 'bob').canRoute, false);
  assert.equal(lucidInvocationView(code, 'request', 'alice').link, null);
  assert.equal(
    lucidInvocationView(
      { ...code, routingState: 'general' },
      'request',
      'alice',
    ).canRoute,
    false,
  );
});

test('private follow-up controls belong to the invoker and do not link a nonexistent shared reply', () => {
  const reminder = { ...run, status: 'completed' as const, hasFollowup: true };
  assert.equal(lucidInvocationView(reminder, 'request', 'alice').canFollowup, true);
  assert.equal(lucidInvocationView(reminder, 'request', 'bob').canFollowup, false);
  assert.equal(lucidInvocationView(reminder, 'request', null).canFollowup, false);
  assert.equal(lucidInvocationView(reminder, 'request', 'alice').link, null);
});
