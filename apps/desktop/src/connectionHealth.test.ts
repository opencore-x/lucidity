import assert from 'node:assert/strict';
import test from 'node:test';
import { connectionHours, readingLevel } from '../renderer/connectionHealthModel.js';

test('the chart distinguishes missing observations, inactive time and carried drops', () => {
  const now = new Date(2026, 11, 30, 15, 0).getTime();
  const minute = 60_000;
  const day = connectionHours({
    computerId: 'selected', sampledAt: now, history: { observedFrom: now - 180 * minute, outages: [
      { start: now - 150 * minute, end: now - 90 * minute, cause: 'unknown', drop: true },
      { start: now - 120 * minute, end: now - 90 * minute, cause: 'sleep', drop: false },
      { start: now - 45 * minute, end: now - 25 * minute, cause: 'sleep', drop: false },
    ] },
  }, now);
  assert.equal(day.length, 15);
  const today = day.at(-1)!;
  assert.equal(readingLevel(today[11]!), 'missing');
  assert.deepEqual([today[12]!.drops, today[12]!.downtime, today[12]!.longest], [1, 30 * minute, 30 * minute]);
  assert.deepEqual([today[13]!.drops, today[13]!.downtime], [0, 30 * minute]);
  assert.equal(readingLevel(today[14]!), 'inactive');
  assert.equal(readingLevel(today[15]!), 'missing');
  assert.equal(readingLevel(connectionHours(undefined, now).at(-1)![14]!), 'missing');
});
