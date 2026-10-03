import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GoalSchema,
  GoalTimeframeSchema,
  dueGoalPeriods,
  goalDaysRemaining,
  goalPeriod,
} from './goals.js';

const goal = GoalSchema.parse({
  id: '01900000-0000-7000-8000-000000000001',
  title: 'Launch Lucidity in October',
  timeframe: {
    start: '2026-10-01',
    end: '2026-10-31',
    precision: 'month',
    timeZone: 'Asia/Kolkata',
  },
  revision: 1,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
});

test('calendar duration uses the goal zone, including DST and deadlines that passed', () => {
  assert.equal(
    goalDaysRemaining(goal.timeframe, new Date('2026-10-18T19:00:00Z')),
    12,
  );
  assert.equal(
    goalDaysRemaining(goal.timeframe, new Date('2026-11-01T12:00:00Z')),
    -1,
  );
  const dst = {
    ...goal.timeframe,
    start: '2026-03-01',
    end: '2026-03-09',
    timeZone: 'America/New_York',
  };
  assert.equal(goalDaysRemaining(dst, new Date('2026-03-08T06:00:00Z')), 1);
});
test('invalid calendar dates, inverted durations and unknown time zones are rejected', () => {
  for (const patch of [
    { end: '2026-02-30' },
    { end: '2026-09-01' },
    { timeZone: 'On/TheMoon' },
  ])
    assert.equal(
      GoalTimeframeSchema.safeParse({ ...goal.timeframe, ...patch }).success,
      false,
    );
});
test('reviews cover completed local calendar periods, including leap years', () => {
  assert.deepEqual(goalPeriod('weekly', '2026-10-19'), {
    start: '2026-10-12',
    end: '2026-10-18',
    key: 'weekly:2026-10-12',
  });
  assert.deepEqual(goalPeriod('monthly', '2024-03-01'), {
    start: '2024-02-01',
    end: '2024-02-29',
    key: 'monthly:2024-02-01',
  });
  assert.equal(goalPeriod('yearly', '2027-01-01').end, '2026-12-31');
});
test('sleep catches up once, without fabricated check days or repeating reviews', () => {
  const now = new Date('2026-11-02T04:00:00Z');
  const due = dueGoalPeriods(goal, [], now);
  assert.deepEqual(
    due.map((p) => p.key),
    ['daily:2026-11-02', 'weekly:2026-10-26', 'monthly:2026-10-01'],
  );
  assert.deepEqual(dueGoalPeriods(goal, due, now), []);
  assert.deepEqual(dueGoalPeriods({ ...goal, status: 'paused' }, [], now), []);
  assert.deepEqual(dueGoalPeriods({ ...goal, tracking: false }, [], now), []);
  assert.deepEqual(
    dueGoalPeriods(goal, [], new Date('2026-09-30T00:00:00Z')),
    [],
  );
});
test('a new goal does not receive reviews for periods before it existed', () => {
  assert.deepEqual(
    dueGoalPeriods(goal, [], new Date('2026-10-02T04:00:00Z')).map(
      (p) => p.cadence,
    ),
    ['daily'],
  );
});
