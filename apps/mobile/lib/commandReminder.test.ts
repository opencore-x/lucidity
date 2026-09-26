import assert from 'node:assert/strict';
import test from 'node:test';
import { CommandStepSchema, type Task } from '@lucidity/shared';
import { commandReminderChange } from './commandReminder';

const task = {
  id: '01a0d7cf-0000-7000-8000-000000000001', title: 'Wish Nitin a happy birthday',
  dueDate: new Date('2027-09-25T00:00:00Z'), recurringFrequency: 'yearly' as const,
  recurrenceTimeZone: 'Asia/Kolkata', recurringReminder: null,
  reminderAt: new Date('2027-09-24T16:30:00Z'),
};
const rule = { daysBefore: 1, time: '22:00' };
const step = { kind: 'remind_recurring' as const, task: { id: task.id, title: task.title }, rule };

test('a recurring voice reminder replaces the absolute override and preserves the series timezone', () => {
  assert.deepEqual(CommandStepSchema.parse(step), step);
  const change = commandReminderChange(task, step, 'America/Los_Angeles');
  assert.deepEqual(change.data, { recurringReminder: rule, recurrenceTimeZone: 'Asia/Kolkata', reminderAt: null });
  assert.deepEqual(change.undo, { recurringReminder: null, recurrenceTimeZone: 'Asia/Kolkata', reminderAt: task.reminderAt });
  assert.match(change.reply!, /every occurrence \(Asia\/Kolkata\)/);
});

test('server commands validate the latest task before writing a recurring reminder', () => {
  assert.throws(() => commandReminderChange({ ...task, recurringFrequency: null }, step, 'UTC'), /make it repeat first/);
  assert.throws(() => commandReminderChange({ ...task, dueDate: null }, step, 'UTC'), /due date/);
  assert.equal(CommandStepSchema.safeParse({ ...step, rule: { daysBefore: 32, time: '25:00' } }).success, false);
});

test('remove reminder clears both schedules and Undo restores both', () => {
  const change = commandReminderChange({ ...task, recurringReminder: rule } as Task, {
    kind: 'remind', task, reminderAt: null, reminderLabel: null,
  }, 'UTC');
  assert.deepEqual(change.data, { reminderAt: null, recurringReminder: null });
  assert.deepEqual(change.undo, { reminderAt: task.reminderAt, recurringReminder: rule });
});

test('an explicitly dated reminder overrides only one occurrence without changing the repeating rule', () => {
  const at = '2027-09-24T15:00:00Z';
  const step = { kind: 'remind' as const, task, reminderAt: at, reminderLabel: 'September 24 at 8:30pm' };
  const change = commandReminderChange(task, step, 'UTC', Date.parse('2026-09-27T00:00:00Z'));
  assert.deepEqual(change.data, { reminderAt: new Date(at) });
  assert.deepEqual(change.undo, { reminderAt: task.reminderAt });
  for (const value of ['invalid', '2020-01-01T00:00:00Z']) assert.throws(() => commandReminderChange(task, { ...step, reminderAt: value }, 'UTC'), /future/);
});
