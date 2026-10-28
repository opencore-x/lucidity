import type { Task, UpdateTask } from '@lucidity/shared';
import { deviceTimeZone, REMINDER_DAYS } from './recurrenceDisplay';

type ReminderTask = Pick<
  Task,
  'recurringReminder' | 'reminderAt' | 'recurrenceTimeZone'
>;

export function taskReminderSelection(task: ReminderTask): string {
  return task.recurringReminder
    ? String(task.recurringReminder.daysBefore)
    : task.reminderAt
      ? 'once'
      : 'off';
}

export function taskReminderOptions(task: ReminderTask) {
  const rule = task.recurringReminder;
  return [
    { value: 'off', label: 'None' },
    ...REMINDER_DAYS.map((day) => ({
      value: String(day.value),
      label: day.value === 0 ? 'On due date' : day.label,
    })),
    { value: 'once', label: 'Once' },
    ...(rule && !REMINDER_DAYS.some((day) => day.value === rule.daysBefore)
      ? [
          {
            value: String(rule.daysBefore),
            label: `${rule.daysBefore} days before`,
          },
        ]
      : []),
  ];
}

export function taskReminderUpdate(
  task: ReminderTask,
  selection: string,
  now = Date.now(),
): UpdateTask {
  if (selection === 'off') return { recurringReminder: null, reminderAt: null };
  if (selection === 'once')
    return {
      recurringReminder: null,
      reminderAt: new Date(now + 60 * 60 * 1000),
    };
  return {
    recurringReminder: {
      daysBefore: Number(selection),
      time: task.recurringReminder?.time ?? '09:00',
    },
    recurrenceTimeZone: task.recurrenceTimeZone ?? deviceTimeZone(),
    reminderAt: null,
  };
}
