import { z } from 'zod';

/** iOS and Android look the notification buttons up by this id. It must not contain ':' or '-'. */
export const TASK_REMINDER_CATEGORY = 'task_reminder';
export const SNOOZE_REMINDER_MS = 60 * 60_000;

/** `from` is the reminder time that was notified, so a later edit is never overwritten. */
export const SnoozeReminderSchema = z.object({
  occurrenceId: z.uuid().optional(),
  from: z.iso.datetime(),
  until: z.iso.datetime(),
}).strict();
export type SnoozeReminder = z.infer<typeof SnoozeReminderSchema>;
