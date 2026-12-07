import { tasks, taskOccurrences, eq, and, sql } from '@lucidity/db';
import type { SnoozeReminder } from '@lucidity/shared';
import { db, withDatabaseTransaction } from './db.js';
import { withTaskActor, type TaskActor } from './taskActivity.js';
import { createError, notFoundError } from './errors.js';

const changed = () => createError('REMINDER_CHANGED', 'This reminder has changed since it was sent.', 409);

/**
 * Move the one reminder a notification was sent for. A one-time reminder lives on the task,
 * a repeating one on its occurrence. A retry finds the time already moved and writes nothing.
 */
export async function snoozeReminder(taskId: string, request: SnoozeReminder, actor: TaskActor) {
  const from = new Date(request.from);
  const until = new Date(request.until);
  await withDatabaseTransaction(async () => {
    // Same lock order as every other task writer.
    await db.execute(sql`SELECT pg_advisory_xact_lock_shared(721439811123)`);
    await db.execute(sql`SELECT id FROM ${tasks} WHERE id = ${taskId}::uuid FOR UPDATE`);
    const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    if (!task || task.deletedAt) throw notFoundError('Task not found');
    const [occurrence] = request.occurrenceId
      ? await db.select().from(taskOccurrences)
        .where(and(eq(taskOccurrences.id, request.occurrenceId), eq(taskOccurrences.taskId, taskId)))
      : [];
    if (request.occurrenceId && !occurrence) throw notFoundError('Occurrence not found');
    if (!!task.recurringFrequency !== !!occurrence) throw changed();
    if (occurrence && (occurrence.version !== task.recurrenceVersion || occurrence.state === 'cancelled')) throw changed();
    if (occurrence ? occurrence.state !== 'pending' : task.status === 'completed') {
      throw createError('REMINDER_DONE', 'This is already done.', 409);
    }
    const current = occurrence ? occurrence.reminderAt : task.reminderAt;
    if (current?.getTime() === until.getTime()) return;
    if (current?.getTime() !== from.getTime()) throw changed();
    if (until.getTime() <= Date.now()) throw createError('SNOOZE_EXPIRED', 'That snooze time has passed.', 409);
    if (!occurrence) {
      await withTaskActor(actor, (database) => database.update(tasks)
        .set({ reminderAt: until }).where(eq(tasks.id, taskId)));
      return;
    }
    await withTaskActor(actor, (database) => database.update(taskOccurrences)
      .set({ oneTimeReminderAt: until, reminderAt: until }).where(eq(taskOccurrences.id, occurrence.id)));
    // Projects the current occurrence's reminder onto the series row.
    await db.execute(sql`SELECT maintain_task_occurrences(${taskId}::uuid)`);
  });
  const [saved] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  return saved!;
}
