import test from 'node:test';
import assert from 'node:assert/strict';
import { relativeMessageTime } from './messageTime';

test('relative message times handle minute, hour and day boundaries and clock skew', () => {
  const now = 1_800_000_000_000;
  for (const [minutes, label] of [[0, 'Just now'], [0.9, 'Just now'], [1, '1 min ago'], [55, '55 min ago'], [60, '1 hr ago'], [300, '5 hr ago'], [1440, '1 day ago'], [2880, '2 days ago'], [-1, 'Just now']] as const) {
    assert.equal(relativeMessageTime(now - minutes * 60_000, now), label);
  }
});
