import assert from 'node:assert/strict';
import test from 'node:test';
import type { Task, TaskOccurrence } from '@lucidity/shared';
import { visibleOccurrences } from './recurrenceDisplay';

const task = { currentOccurrenceId: 'current' } as Task;
function occurrence(id: string, dueDate: string, state: TaskOccurrence['state'] = 'pending') {
  return { id, dueDate, scheduledDate: dueDate, state } as TaskOccurrence;
}

test('upcoming dates run forward, followed by the most recent history', () => {
  const rows = [
    occurrence('last-year', '2025-09-25', 'completed'),
    occurrence('later', '2029-09-25'),
    occurrence('current', '2027-09-25'),
    occurrence('next', '2028-09-25'),
    occurrence('this-year', '2026-09-25', 'skipped'),
    occurrence('cancelled', '2030-09-25', 'cancelled'),
  ];
  assert.deepEqual(visibleOccurrences(task, rows, true).map((row) => row.id),
    ['current', 'next', 'later', 'this-year', 'last-year']);
  assert.deepEqual(visibleOccurrences(task, rows, false).map((row) => row.id), ['current']);
});

test('a rescheduled upcoming date sorts by its actual due date', () => {
  const moved = { ...occurrence('moved', '2028-08-01'), scheduledDate: '2029-09-25' };
  const rows = [occurrence('next', '2028-09-25'), moved, occurrence('current', '2027-09-25')];
  assert.deepEqual(visibleOccurrences(task, rows, true).map((row) => row.id),
    ['current', 'moved', 'next']);
});

test('opening a notification keeps that date first and uses its fetched state', () => {
  const stale = occurrence('focused', '2026-09-25');
  const saved = occurrence('focused', '2026-09-25', 'completed');
  const rows = [stale, occurrence('current', '2027-09-25'), saved];
  const visible = visibleOccurrences(task, rows, true, stale.id);
  assert.deepEqual(visible.map((row) => row.id), ['focused', 'current']);
  assert.equal(visible[0].state, 'completed');
});
