import test from 'node:test';
import assert from 'node:assert/strict';
import type { LucidInvocation } from '@lucidity/shared';
import { lucidChatStatus } from './lucidChatStatus';
const run = { status: 'running', detail: 'Working' } as LucidInvocation;
test('only actual running work animates, while waiting and permission states stay explicit', () => {
  assert.equal(lucidChatStatus(run)?.working, true);
  for (const patch of [{ status: 'queued' }, { routingState: 'needs_consent' }, { routingState: 'needs_repository' }, { detail: 'Connection lost. Reconnect your computer to recover this run; it will not be started again.' }, { status: 'stopped' }]) {
    assert.equal(lucidChatStatus({ ...run, ...patch } as LucidInvocation)?.working, false);
  }
  assert.equal(lucidChatStatus({ ...run, status: 'completed' }), undefined);
});
test('failure copy is readable without losing specific server explanations', () => {
  assert.equal(lucidChatStatus({ ...run, status: 'failed', detail: 'Lucid could not finish this run. Send a new request to try again.' })?.text,
    'Lucid could not finish this reply. Send a new @lucid message to try again.');
  const detail = 'Your connection was removed. Reconnect before asking Lucid.';
  assert.equal(lucidChatStatus({ ...run, status: 'invalidated', detail })?.text, detail);
});
