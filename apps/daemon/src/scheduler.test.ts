import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Scheduler } from './scheduler.js';

// `*/5` on a 24-hour field does not divide the day evenly — it fires at 0,5,10,15,20 and
// then jumps 4 hours across midnight. Only whole divisors of 24 give an even cadence, but
// rejecting non-divisors outright would be more surprise than help, so the guard is just
// the range; this test pins the fact that the pattern is hours-based and anchored on the
// hour, which is what callers are actually relying on.
test('scheduleEveryHours: fires on the hour at the given interval', () => {
  const scheduler = new Scheduler();
  try {
    const job = scheduler.scheduleEveryHours(4, () => {}, { timezone: 'UTC' });
    const next = job.nextRun();
    assert.ok(next);
    assert.equal(next.getUTCMinutes(), 0);
    assert.equal(next.getUTCHours() % 4, 0);
  } finally {
    scheduler.stop();
  }
});

test('scheduleEveryHours: rejects an interval that is not whole hours in range', () => {
  const scheduler = new Scheduler();
  try {
    assert.throws(() => scheduler.scheduleEveryHours(0, () => {}), /1 to 23/);
    assert.throws(() => scheduler.scheduleEveryHours(24, () => {}), /1 to 23/);
    assert.throws(() => scheduler.scheduleEveryHours(1.5, () => {}), /1 to 23/);
  } finally {
    scheduler.stop();
  }
});

// stop() has to clear the list too, or a second stop() double-stops stale handles and a
// long-lived daemon leaks a job per reload.
test('stop: clears the scheduled jobs', () => {
  const scheduler = new Scheduler();
  scheduler.scheduleEveryHours(4, () => {});
  scheduler.scheduleDaily('09:00', () => {});
  scheduler.stop();
  scheduler.stop();
});
