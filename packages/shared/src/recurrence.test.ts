import test from 'node:test';
import assert from 'node:assert/strict';
import { displayTaskDueDate } from './recurrence.js';

test('date-only occurrences keep their day on both sides of UTC', () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ['America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Auckland']) {
      process.env.TZ = zone;
      for (const recurrence of [{ recurringFrequency: 'yearly' }, { dueDatePrecision: 'date', dueTimeZone: 'UTC' }]) {
        const date = displayTaskDueDate({ dueDate: '2027-09-25T00:00:00Z', ...recurrence })!;
        assert.equal(date.getFullYear(), 2027, zone);
        assert.equal(date.getMonth(), 8, zone);
        assert.equal(date.getDate(), 25, zone);
      }
      assert.equal(displayTaskDueDate({ dueDate: '2027-09-24T16:30:00Z' })!.toISOString(), '2027-09-24T16:30:00.000Z');
    }
    assert.equal(displayTaskDueDate({ dueDate: null }), null);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
