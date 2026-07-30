import test from 'node:test';
import assert from 'node:assert/strict';
import { localDateOf } from './localDate.js';

/**
 * These run under whatever TZ the process has, so they assert the *property* that matters
 * rather than a hardcoded string: the answer must track the local calendar, never UTC.
 * Run the suite with `TZ=Asia/Kolkata` or `TZ=Pacific/Honolulu` to see the difference bite.
 */

// The property in one line: same wall-clock parts in, same date out.
test('returns the local calendar parts, whatever the zone', () => {
  const d = new Date(2026, 6, 20, 13, 30); // 20 July 2026, 13:30 local
  assert.equal(localDateOf(d), '2026-07-20');
});

test('pads single-digit months and days', () => {
  assert.equal(localDateOf(new Date(2026, 0, 5, 12, 0)), '2026-01-05');
});

// Late evening local is the case that breaks a UTC-derived date east of Greenwich.
test('a late-evening capture stays on today', () => {
  const d = new Date(2026, 6, 20, 23, 45);
  assert.equal(localDateOf(d), '2026-07-20');
});

// Just-after-midnight local is the mirror image, and the one people feel most strongly
// about — "last night" must not become tomorrow's page.
test('a just-after-midnight capture is the new day, not the old one', () => {
  const d = new Date(2026, 6, 21, 0, 15);
  assert.equal(localDateOf(d), '2026-07-21');
});

// The regression this function exists to prevent.
//
// Which end of the day diverges depends on the sign of the offset — ahead of UTC
// (Asia/Kolkata) it's the early morning that lands on the previous UTC date, behind it
// (Pacific/Honolulu) it's the late evening that lands on the next one. So probe both ends
// and require that anywhere off UTC, at least one of them disagrees with `toISOString()`.
test('does not fall back to the UTC date', () => {
  const lateEvening = new Date(2026, 6, 20, 23, 45);
  const earlyMorning = new Date(2026, 6, 20, 0, 15);

  assert.equal(localDateOf(lateEvening), '2026-07-20');
  assert.equal(localDateOf(earlyMorning), '2026-07-20');

  if (lateEvening.getTimezoneOffset() !== 0) {
    const diverges =
      localDateOf(lateEvening) !== lateEvening.toISOString().slice(0, 10) ||
      localDateOf(earlyMorning) !== earlyMorning.toISOString().slice(0, 10);
    assert.ok(diverges, 'off UTC, one end of the day must disagree with the UTC date');
  }
});

test('year boundaries', () => {
  assert.equal(localDateOf(new Date(2026, 11, 31, 23, 59)), '2026-12-31');
  assert.equal(localDateOf(new Date(2027, 0, 1, 0, 1)), '2027-01-01');
});

// A leap day is a real date and must survive the padding path.
test('leap day', () => {
  assert.equal(localDateOf(new Date(2028, 1, 29, 9, 0)), '2028-02-29');
});
