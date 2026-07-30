import test from 'node:test';
import assert from 'node:assert/strict';
import { dayLabel, parseLocalDate, daysBetween, daySubtitle } from './journalDates.js';

const TODAY = '2026-07-30';

test('today and yesterday are named, not dated', () => {
  assert.equal(dayLabel('2026-07-30', TODAY), 'Today');
  assert.equal(dayLabel('2026-07-29', TODAY), 'Yesterday');
});

// Inside the last week a weekday is the most useful handle.
test('within the week reads as a weekday', () => {
  assert.equal(dayLabel('2026-07-27', TODAY), parseLocalDate('2026-07-27').toLocaleDateString(undefined, { weekday: 'long' }));
});

// Past a week "Tuesday" stops being unambiguous, so it becomes a date.
test('older than a week gets a real date', () => {
  const label = dayLabel('2026-07-01', TODAY);
  assert.ok(/July/.test(label), label);
  assert.ok(!/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$/.test(label), label);
});

test('a previous year carries the year', () => {
  assert.ok(/2025/.test(dayLabel('2025-11-02', TODAY)));
});

/**
 * The regression this file exists for. `new Date('2026-07-30')` is UTC midnight by spec,
 * so west of Greenwich it renders as the 29th — the same off-by-one-day bug the feature is
 * built to avoid, sneaking back in through a label.
 */
test('parses as a local date, not UTC midnight', () => {
  const d = parseLocalDate('2026-07-30');
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 6);
  assert.equal(d.getDate(), 30);
});

test('day arithmetic', () => {
  assert.equal(daysBetween(TODAY, '2026-07-30'), 0);
  assert.equal(daysBetween(TODAY, '2026-07-23'), 7);
  // Across a month boundary.
  assert.equal(daysBetween('2026-08-02', '2026-07-30'), 3);
});

// A DST shift must not turn a day into 0 or 2 — the local-midnight parse plus rounding is
// what keeps this honest.
test('day arithmetic survives a DST boundary', () => {
  assert.equal(daysBetween('2026-03-30', '2026-03-29'), 1);
  assert.equal(daysBetween('2026-11-02', '2026-11-01'), 1);
});

test('subtitle pluralises and rounds', () => {
  assert.equal(daySubtitle(1, 0), '1 capture');
  assert.equal(daySubtitle(3, 0), '3 captures');
  assert.equal(daySubtitle(3, 120000), '3 captures · 2 min');
  assert.equal(daySubtitle(2, 20000), '2 captures · under a minute');
});
