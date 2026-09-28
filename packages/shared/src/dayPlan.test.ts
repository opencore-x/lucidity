import test from 'node:test';
import assert from 'node:assert/strict';
import { localPlanDate, SaveDayPlanSchema } from './dayPlan.js';

const a = '01900000-0000-7000-8000-000000000001';
const b = '01900000-0000-7000-8000-000000000002';
const plan = { timeZone: 'Asia/Kolkata', revision: 0, mutationId: b,
  items: [{ kind: 'task', taskId: a, occurrenceId: null, focus: true }] };

test('a local planning day crosses UTC and DST boundaries without shifting its date', () => {
  assert.equal(localPlanDate(new Date('2026-09-27T19:00:00Z'), 'Asia/Kolkata'), '2026-09-28');
  assert.equal(localPlanDate(new Date('2026-11-01T06:30:00Z'), 'America/New_York'), '2026-11-01');
});
test('plan validation rejects duplicate links, multiple focuses and invalid zones', () => {
  assert.ok(SaveDayPlanSchema.safeParse(plan).success);
  assert.ok(!SaveDayPlanSchema.safeParse({ ...plan, items: [...plan.items, plan.items[0]] }).success);
  assert.ok(!SaveDayPlanSchema.safeParse({ ...plan, items: [...plan.items, { kind: 'new', taskId: b, title: 'Call Nitin', focus: true }] }).success);
  assert.ok(!SaveDayPlanSchema.safeParse({ ...plan, timeZone: 'Mars/Olympus' }).success);
  assert.ok(!SaveDayPlanSchema.safeParse({ ...plan, items: [{ kind: 'new', taskId: b, title: '  ', focus: false }] }).success);
});
