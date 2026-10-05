import { sql, tasks, taskOccurrences, eq, and, isNull, isNotNull, gt, asc } from '@lucidity/db';
import { db } from './db.js';
import { withTaskActor, type TaskActor } from './taskActivity.js';
import type { UpdateOccurrence } from '@lucidity/shared';
import { notFoundError, createError } from './errors.js';
import { startTaskWorker } from './taskWorkers.js';

export async function updateOccurrence(taskId: string, occurrenceId: string, data: UpdateOccurrence, actor: TaskActor) {
  await withTaskActor(actor, (database) => database.execute(sql`
    SELECT update_task_occurrence(${taskId}::uuid, ${occurrenceId}::uuid,
      ${data.state ?? null}::text, ${data.dueDate ?? null}::date)
  `)).catch((error: unknown) => {
    const cause = (error as { cause?: { code?: string; message?: string } }).cause;
    if (cause?.code === 'P0002') throw notFoundError(cause.message);
    if (cause?.code === '55000') throw createError('CONFLICT', cause.message ?? 'Occurrence changed', 409);
    throw error;
  });
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  const [occurrence] = await db.select().from(taskOccurrences).where(eq(taskOccurrences.id, occurrenceId));
  return { task, occurrence };
}

export async function nextOccurrenceMaintenanceAt(): Promise<number | null> {
  const result = await db.execute(sql`
    SELECT extract(epoch FROM min(
      ((now() AT TIME ZONE recurrence_time_zone)::date + 1)::timestamp AT TIME ZONE recurrence_time_zone
    )) * 1000 AS next_at FROM tasks
    WHERE deleted_at IS NULL AND recurring_frequency IS NOT NULL
  `);
  const at = result.rows[0]?.next_at;
  return at == null ? null : Number(at);
}

/** Task edits maintain their series in a trigger; idle series advance at local midnight. */
export function startOccurrenceWorker() {
  let after: string | undefined;
  return startTaskWorker({
    run: async signal => {
      const page = await db.select({ id: tasks.id }).from(tasks).where(and(
        isNull(tasks.deletedAt), isNotNull(tasks.recurringFrequency), after ? gt(tasks.id, after) : undefined,
      )).orderBy(asc(tasks.id)).limit(100);
      for (const task of page) {
        if (signal.aborted) return null;
        await withTaskActor({ userId: null, kind: 'system' }, (database) => database.execute(sql`
          SELECT maintain_task_occurrences(${task.id}::uuid)
        `));
        after = task.id;
      }
      if (page.length === 100) return Date.now();
      after = undefined;
      return signal.aborted ? null : nextOccurrenceMaintenanceAt();
    },
    onError: error => { console.error('Occurrence maintenance failed', error); },
  });
}

/** Offline rows capture the server's immutable series identity before a UUID is downloaded. */
export async function resolveSyncOccurrence(taskId: string, occurrenceId: string, identity?: { version: number; ordinal: number }) {
  const [byId] = await db.select().from(taskOccurrences).where(and(eq(taskOccurrences.id, occurrenceId), eq(taskOccurrences.taskId, taskId)));
  if (byId) {
    if (identity && (byId.version !== identity.version || byId.ordinal !== identity.ordinal)) {
      throw createError('SYNC_OCCURRENCE_CHANGED', 'The selected occurrence identity changed.', 409);
    }
    return byId;
  }
  if (!identity) return undefined;
  await db.execute(sql`SELECT maintain_task_occurrences(${taskId}::uuid)`);
  // An offline series may upload after the server's rolling window has passed
  // a captured day. Derive that occurrence from the current rule, never from a
  // client-supplied date. An obsolete rule version cannot create new history.
  await db.execute(sql`
    INSERT INTO task_occurrences(task_id, version, ordinal, scheduled_date, due_date, reminder_at)
    SELECT id, recurrence_version, ${identity.ordinal}::integer,
      recurrence_date(recurrence_anchor, recurring_frequency, ${identity.ordinal}::integer),
      recurrence_date(recurrence_anchor, recurring_frequency, ${identity.ordinal}::integer),
      occurrence_reminder(recurrence_date(recurrence_anchor, recurring_frequency, ${identity.ordinal}::integer), recurring_reminder, recurrence_time_zone)
    FROM tasks WHERE id = ${taskId}::uuid AND recurrence_version = ${identity.version}::integer
      AND recurring_frequency IS NOT NULL AND deleted_at IS NULL
    ON CONFLICT(task_id, version, ordinal) DO NOTHING
  `);
  const [byIdentity] = await db.select().from(taskOccurrences).where(and(eq(taskOccurrences.taskId, taskId), eq(taskOccurrences.version, identity.version), eq(taskOccurrences.ordinal, identity.ordinal)));
  return byIdentity;
}
