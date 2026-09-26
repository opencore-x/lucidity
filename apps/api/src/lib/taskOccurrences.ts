import { sql, tasks, taskOccurrences, eq, and, isNull, isNotNull, gt, asc } from '@lucidity/db';
import { db } from './db.js';
import { withTaskActor, type TaskActor } from './taskActivity.js';
import type { UpdateOccurrence } from '@lucidity/shared';
import { notFoundError, createError } from './errors.js';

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

/** Walk every active series in bounded batches; replicas serialize on each task's row. */
export function startOccurrenceWorker(): () => void {
  let running = false, stopped = false;
  let after: string | undefined;
  const sweep = async () => {
    if (running || stopped) return;
    running = true;
    try {
      const page = await db.select({ id: tasks.id }).from(tasks).where(and(
        isNull(tasks.deletedAt), isNotNull(tasks.recurringFrequency), after ? gt(tasks.id, after) : undefined,
      )).orderBy(asc(tasks.id)).limit(100);
      for (const task of page) {
        if (stopped) break;
        await withTaskActor({ userId: null, kind: 'system' }, (database) => database.execute(sql`
          SELECT maintain_task_occurrences(${task.id}::uuid)
        `));
        after = task.id;
      }
      if (page.length < 100) after = undefined;
    } catch (error) { console.error('Occurrence maintenance failed', error); }
    finally { running = false; }
  };
  const timer = setInterval(() => void sweep(), 60_000);
  timer.unref();
  void sweep();
  return () => { stopped = true; clearInterval(timer); };
}
