import { relativeReminderLabel, type CommandExecutableStep, type Task, type UpdateTask } from '@lucidity/shared';

type ReminderStep = Extract<CommandExecutableStep, { kind: 'remind' | 'remind_recurring' }>;
type ReminderTask = Pick<Task, 'title' | 'dueDate' | 'recurringFrequency' | 'recurrenceTimeZone' | 'recurringReminder' | 'reminderAt'>;

/** Resolve against the freshly loaded task, so both local and server commands obey the same rules. */
export function commandReminderChange(task: ReminderTask, step: ReminderStep, deviceZone: string, now = Date.now()): {
  data: UpdateTask; undo: UpdateTask; reply?: string;
} {
  const previousAt = task.reminderAt ? new Date(task.reminderAt) : null;
  if (step.kind === 'remind_recurring') {
    if (!task.recurringFrequency || !task.dueDate) throw new Error(`Give “${task.title}” a due date and make it repeat first.`);
    const zone = task.recurrenceTimeZone ?? deviceZone;
    return {
      data: { recurringReminder: step.rule, recurrenceTimeZone: zone, reminderAt: null },
      undo: { recurringReminder: task.recurringReminder ?? null, recurrenceTimeZone: task.recurrenceTimeZone ?? zone, reminderAt: previousAt },
      reply: `Reminder for “${task.title}”: ${relativeReminderLabel(step.rule)} (${zone}).`,
    };
  }
  if (step.reminderAt !== null) {
    const at = new Date(step.reminderAt);
    if (!Number.isFinite(at.getTime()) || at.getTime() <= now) throw new Error('Choose a reminder time in the future.');
    return { data: { reminderAt: at }, undo: { reminderAt: previousAt } };
  }
  return {
    data: { reminderAt: null, recurringReminder: null },
    undo: { reminderAt: previousAt, recurringReminder: task.recurringReminder ?? null },
  };
}
