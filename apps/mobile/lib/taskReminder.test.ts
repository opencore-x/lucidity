import test from 'node:test';
import assert from 'node:assert/strict';
import {
  taskReminderOptions,
  taskReminderSelection,
  taskReminderUpdate,
} from './taskReminder';

const task = {
  reminderAt: null,
  recurringReminder: { daysBefore: 1, time: '22:00' },
  recurrenceTimeZone: 'Asia/Kolkata',
};

test('switching a repeating reminder to once clears its rule and uses an hour from now', () => {
  const update = taskReminderUpdate(
    task,
    'once',
    Date.parse('2026-10-28T10:00:00Z'),
  );
  assert.equal(update.recurringReminder, null);
  assert.equal(
    new Date(update.reminderAt!).toISOString(),
    '2026-10-28T11:00:00.000Z',
  );
  assert.equal(
    taskReminderSelection({ ...task, ...update } as Parameters<typeof taskReminderSelection>[0]),
    'once',
  );
});

test('None clears both kinds, including legacy tasks with both fields set', () => {
  const update = taskReminderUpdate({ ...task, reminderAt: new Date() }, 'off');
  assert.deepEqual(update, { recurringReminder: null, reminderAt: null });
  assert.equal(
    taskReminderSelection({ ...task, ...update } as Parameters<typeof taskReminderSelection>[0]),
    'off',
  );
});

test('repeating selection retains the clock and zone and removes a one-time alert', () => {
  assert.deepEqual(
    taskReminderUpdate({ ...task, reminderAt: new Date() }, '7'),
    {
      recurringReminder: { daysBefore: 7, time: '22:00' },
      recurrenceTimeZone: 'Asia/Kolkata',
      reminderAt: null,
    },
  );
  assert.deepEqual(
    taskReminderUpdate({ ...task, recurringReminder: null }, '0'),
    {
      recurringReminder: { daysBefore: 0, time: '09:00' },
      recurrenceTimeZone: 'Asia/Kolkata',
      reminderAt: null,
    },
  );
});

test('a custom offset saved by another client stays visible and selectable', () => {
  const custom = {
    ...task,
    recurringReminder: { daysBefore: 3, time: '06:30' },
  };
  assert.equal(taskReminderSelection(custom), '3');
  assert.ok(
    taskReminderOptions(custom).some(
      (option) => option.value === '3' && option.label === '3 days before',
    ),
  );
});
