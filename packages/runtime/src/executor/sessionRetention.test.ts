import test from 'node:test';
import assert from 'node:assert/strict';
import { RetainedSessions, type SessionEvent } from './sessionRetention.js';

test('retention rejects invalid budgets and zero disables idle processes', async () => {
  for (const maxIdleSessions of [-1, 0.5, NaN, 33])
    assert.throws(
      () =>
        new RetainedSessions(
          () => {},
          () => true,
          { maxIdleSessions },
        ),
      /maxIdleSessions/,
    );
  for (const idleTtlMs of [-1, Infinity, 0.5, 3_600_001])
    assert.throws(
      () =>
        new RetainedSessions(
          () => {},
          () => true,
          { idleTtlMs },
        ),
      /idleTtlMs/,
    );
  const closed: string[] = [];
  const pool = new RetainedSessions<string>(
    (id) => {
      closed.push(id);
    },
    () => true,
    { idleTtlMs: 0 },
  );
  await pool.keep('first', 'first');
  assert.deepEqual(closed, ['first']);
  assert.equal(await pool.take('first'), undefined);
  await pool.dispose();
});

test('least recently used idle sessions close; active sessions do not count toward the budget', async () => {
  const closed: string[] = [],
    events: SessionEvent[] = [];
  const pool = new RetainedSessions<string>(
    (id) => {
      closed.push(id);
    },
    () => true,
    { maxIdleSessions: 2 },
    (event) => events.push(event),
  );
  await pool.keep('a', 'a');
  await pool.keep('b', 'b');
  assert.equal(await pool.take('a'), 'a');
  await pool.keep('c', 'c');
  assert.deepEqual(closed, []);
  await pool.keep('a', 'a');
  assert.deepEqual(closed, ['b']);
  await pool.dispose();
  assert.deepEqual(
    events.filter((e) => e.action === 'closed').map((e) => e.reason),
    ['capacity', 'shutdown', 'shutdown'],
  );
});

test('a diagnostics callback cannot prevent cleanup or reuse', async () => {
  let closed = 0;
  const pool = new RetainedSessions<string>(
    () => {
      closed++;
    },
    () => true,
    {},
    () => {
      throw Error('logger');
    },
  );
  await pool.keep('a', 'a');
  assert.equal(await pool.take('a'), 'a');
  await pool.keep('a', 'a');
  await pool.dispose();
  assert.equal(closed, 1);
});
