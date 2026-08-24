import { tasks, and, inArray, sql } from '@lucidity/db';
import { db } from './db.js';
import { taskAccessCondition } from './authz.js';

type WithId = { id: string };

/**
 * Attach each task's direct-child progress.
 *
 * A second pass rather than a join, for the same reasons as {@link withAssignees}: the list
 * queries select whole rows, and one grouped query over the returned ids is less work than
 * fanning an aggregate across every row.
 *
 * Scoped by the same read condition as the list itself, so a child in a project the caller
 * can't read is not counted. Both fields are omitted when a task has no visible children,
 * which is most rows.
 */
export async function withSubtaskCounts<T extends WithId>(
  rows: T[],
  userId: string,
  accessibleIds: string[],
): Promise<(T & { subtaskTotal?: number; subtaskCompleted?: number })[]> {
  if (rows.length === 0) return rows;

  const counts = await db
    .select({
      parentTaskId: tasks.parentTaskId,
      total: sql<number>`count(*)`,
      completed: sql<number>`count(*) filter (where ${tasks.status} = 'completed')`,
    })
    .from(tasks)
    .where(
      and(
        taskAccessCondition(userId, accessibleIds),
        inArray(
          tasks.parentTaskId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .groupBy(tasks.parentTaskId);

  const byParent = new Map(
    counts.map((c) => [
      c.parentTaskId!,
      { total: Number(c.total), completed: Number(c.completed) },
    ]),
  );

  return rows.map((r) => {
    const c = byParent.get(r.id);
    return c ? { ...r, subtaskTotal: c.total, subtaskCompleted: c.completed } : r;
  });
}
