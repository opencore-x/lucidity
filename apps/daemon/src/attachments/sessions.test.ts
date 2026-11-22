import test from 'node:test';
import assert from 'node:assert/strict';
import { AttachmentSessions } from './sessions.js';

test('sessions are random, expire on time and never grow without bound', () => {
  let clock = 1_000_000;
  const sessions = new AttachmentSessions(60_000, () => clock, 3);
  const first = sessions.mint(), second = sessions.mint();
  assert.notEqual(first.token, second.token);
  assert.match(first.token, /^[a-f0-9]{64}$/);
  assert.equal(first.expiresAt, new Date(1_060_000).toISOString());
  assert.equal(sessions.verify(first.token), true);
  assert.equal(sessions.verify(first.token.toUpperCase()), false);
  assert.equal(sessions.verify(undefined), false);
  assert.equal(sessions.verify(['x']), false);
  clock += 60_000;
  assert.equal(sessions.verify(first.token), false, 'an expired token is refused');
  const kept = [sessions.mint(), sessions.mint(), sessions.mint(), sessions.mint()];
  assert.equal(sessions.verify(kept[0]!.token), false, 'the oldest token leaves when the cap is reached');
  assert.equal(kept.slice(1).every(item => sessions.verify(item.token)), true);
});
