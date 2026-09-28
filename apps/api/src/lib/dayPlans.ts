import { dayPlans, tasks, projects, taskOccurrences, and, eq, inArray } from '@lucidity/db';
import type { DayPlan, PlanTask } from '@lucidity/shared';
import { db } from './db.js';
import { accessibleProjectIds, taskAccessCondition } from './authz.js';

export type StoredPlan = typeof dayPlans.$inferSelect;

/** Re-evaluate access on every read, never return a title saved before revocation. */
export async function hydrateDayPlans(userId: string, plans: StoredPlan[]): Promise<DayPlan[]> {
  const ids = [...new Set(plans.flatMap((plan) => plan.items.map((item) => item.taskId)))];
  if (!ids.length) return plans.map((plan) => ({ ...pick(plan), items: [] }));
  const [readable, writable] = await Promise.all([
    accessibleProjectIds(userId, 'read'), accessibleProjectIds(userId, 'write'),
  ]);
  const rows = await db.select({ task: tasks, projectName: projects.name, projectKey: projects.key })
    .from(tasks).leftJoin(projects, eq(tasks.projectId, projects.id))
    .where(and(taskAccessCondition(userId, readable), inArray(tasks.id, ids)));
  const allowed = new Map(rows.map((row) => [row.task.id, row]));
  const occurrenceIds = plans.flatMap((plan) => plan.items.flatMap((item) =>
    item.occurrenceId && allowed.has(item.taskId) ? [item.occurrenceId] : []));
  const occurrences = occurrenceIds.length
    ? await db.select().from(taskOccurrences).where(inArray(taskOccurrences.id, occurrenceIds)) : [];
  return plans.map((plan) => ({ ...pick(plan), items: plan.items.map((item) => {
    const row = allowed.get(item.taskId);
    const occurrence = item.occurrenceId
      ? occurrences.find((o) => o.id === item.occurrenceId && o.taskId === item.taskId) : undefined;
    let task: PlanTask | null = null;
    if (row && (!item.occurrenceId || occurrence)) {
      task = { id: row.task.id, title: row.task.title, projectName: row.projectName, projectKey: row.projectKey,
        taskNumber: row.task.taskNumber, occurrenceId: item.occurrenceId,
        completed: occurrence ? occurrence.state === 'completed' || occurrence.state === 'skipped' : row.task.status === 'completed',
        canComplete: (!row.task.projectId || writable.includes(row.task.projectId)) &&
          (occurrence ? occurrence.state !== 'cancelled' : !row.task.recurringFrequency),
      };
    }
    return { ...item, task };
  }) }));
}

function pick(plan: StoredPlan): Omit<DayPlan, 'items'> {
  return { date: plan.date, timeZone: plan.timeZone, revision: plan.revision, updatedAt: plan.updatedAt.toISOString() };
}
