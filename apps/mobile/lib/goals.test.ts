import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goalCardObservation, goalDurationLabel, monthTimeframe } from './goals';
import { GoalSchema, type GoalDetail } from '@lucidity/shared';
const now = new Date('2026-10-19T12:00:00Z');
const detail: GoalDetail = {
  goal: GoalSchema.parse({
    id: '01900000-0000-7000-8000-000000000071',
    title: 'Launch Lucidity',
    revision: 1,
    timeframe: monthTimeframe(2026, 9, 'UTC'),
    createdAt: '2026-10-01T12:00:00Z',
    updatedAt: now.toISOString(),
  }),
  links: [],
  checks: [],
  actions: [],
};
test('goal cards distinguish no check, stale evidence and a paused goal', () => {
  assert.equal(goalCardObservation(detail, now).label, 'Getting started');
  const stale: GoalDetail = {
    ...detail,
    checks: [
      {
        key: 'daily:2026-10-01',
        cadence: 'daily',
        start: '2026-10-01',
        end: '2026-10-01',
        checkedAt: '2026-10-01T12:00:00Z',
        summary: 'A task finished.',
        signal: 'moving',
        references: [],
        evidence: [],
        timeframe: detail.goal.timeframe,
      },
    ],
  };
  assert.equal(goalCardObservation(stale, now).label, 'Waiting for a check');
  assert.equal(goalCardObservation(stale, now).moving, false);
  assert.equal(
    goalCardObservation({ ...stale, goal: { ...stale.goal, status: 'paused' } }, now).label,
    'Paused'
  );
});
test('time remaining is date based and never presented as completion', () => {
  assert.match(goalDurationLabel(detail.goal, now), /12 days left/);
  assert.match(
    goalDurationLabel(detail.goal, new Date('2026-11-01T12:00:00Z')),
    /1 day past target/
  );
  assert.equal(monthTimeframe(2024, 1, 'UTC').end, '2024-02-29');
  assert.equal(monthTimeframe(2026, 12, 'UTC').start, '2027-01-01');
});
