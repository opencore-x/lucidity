import { z } from 'zod';

export const RecurrenceTimeZoneSchema = z.string().max(100).refine((value) => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }).format(); return true; }
  catch { return false; }
}, 'Use an IANA timezone such as Asia/Kolkata');

/** Calendar days and local clock time, deliberately separate from an absolute reminder. */
export const RecurringReminderSchema = z.object({
  daysBefore: z.number().int().min(0).max(31),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
});
export const TaskOccurrenceSchema = z.object({
  id: z.uuid(), taskId: z.uuid(), version: z.number().int(), ordinal: z.number().int(),
  scheduledDate: z.iso.date(), dueDate: z.iso.date(),
  state: z.enum(['pending', 'completed', 'skipped', 'cancelled']),
  reminderAt: z.coerce.date().nullable(), completedAt: z.coerce.date().nullable(),
  oneTimeReminderAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
});
export const UpdateOccurrenceSchema = z.object({
  state: z.enum(['pending', 'completed', 'skipped']).optional(),
  dueDate: z.iso.date().optional(),
}).refine((value) => value.state !== undefined || value.dueDate !== undefined, 'Specify a change');
export type TaskOccurrence = z.infer<typeof TaskOccurrenceSchema>;
export type UpdateOccurrence = z.infer<typeof UpdateOccurrenceSchema>;
export type RecurringReminder = z.infer<typeof RecurringReminderSchema>;

/** Date-only recurrence projections use a UTC storage date, not a midnight instant to localize. */
export function displayTaskDueDate(task: { dueDate?: Date | string | null; recurringFrequency?: string | null; dueDatePrecision?: string | null; dueTimeZone?: string | null }): Date | null {
  if (!task.dueDate) return null;
  const date = new Date(task.dueDate);
  if (task.recurringFrequency || task.dueDatePrecision === 'date' && task.dueTimeZone === 'UTC') {
    return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12);
  }
  return date;
}
