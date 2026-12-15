import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatReceiptLabel, VisibleReceiptTracker } from './chatReceipts.js';

test('a lost receipt retries only IDs visible in the next observation', async () => {
  const tracker = new VisibleReceiptTracker();
  const calls: string[][] = [];
  await tracker.report(['visible-before-disconnect'], async ids => {
    calls.push(ids);
    throw new Error('offline');
  });
  await tracker.report(['visible-after-reconnect'], async ids => { calls.push(ids); });
  await tracker.report(['visible-after-reconnect', 'visible-before-disconnect'], async ids => { calls.push(ids); });
  assert.deepEqual(calls, [['visible-before-disconnect'], ['visible-after-reconnect'], ['visible-before-disconnect']]);
});

test('Seen distinguishes partial group reads from everyone', () => {
  const a = { messageId: 'one', userId: 'a', recipientName: 'Morgan', deliveredAt: 'now', readAt: 'now' };
  const b = { ...a, userId: 'b', recipientName: 'Alex', readAt: null };
  assert.equal(chatReceiptLabel([a]), 'Seen');
  assert.equal(chatReceiptLabel([a, b], true), 'Seen by Morgan · 1 of 2');
  assert.equal(chatReceiptLabel([a, { ...b, readAt: 'later' }], true), 'Seen by everyone · Morgan, Alex');
  assert.equal(chatReceiptLabel([b], true), 'Delivered');
  assert.equal(chatReceiptLabel([], true), 'Sent');
});
