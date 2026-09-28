import { tasks, projects, and, desc, eq, inArray, or, sql } from '@lucidity/db';
import { planningTaskNumbers } from '@lucidity/decisions';
import type { PlanTask } from '@lucidity/shared';
import { db } from './db.js';
import { accessibleProjectIds, taskAccessCondition } from './authz.js';

const STOPWORDS = new Set('the and for with from this that today task tasks ticket issue work want need have plan going should would first then also important about into before after my day'.split(' '));

export async function findPlanningTasks(userId: string, text: string,
  scope: { projectId?: string | null; taskNumber?: number | null; limit?: number } = {},
): Promise<(PlanTask & { projectId: string | null })[]> {
  const [readable, writable] = await Promise.all([accessibleProjectIds(userId), accessibleProjectIds(userId, 'write')]);
  const words = [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((word) => !STOPWORDS.has(word)))].slice(0, 16);
  const numbers = scope.taskNumber ? [scope.taskNumber] : planningTaskNumbers(text);
  const relevance = sql`(
    ${numbers.length ? sql`CASE WHEN ${inArray(tasks.taskNumber, numbers)} THEN 1000 ELSE 0 END` : sql`0`}
    + ${words.length ? sql.join(words.map((word) => sql`CASE WHEN ${tasks.title} ILIKE ${`%${word}%`} THEN 1 ELSE 0 END`), sql` + `) : sql`0`}
  )`;
  const rows = await db.select({ task: tasks, projectName: projects.name, projectKey: projects.key })
    .from(tasks).leftJoin(projects, eq(tasks.projectId, projects.id))
    .where(and(taskAccessCondition(userId, readable), sql`${tasks.status} <> 'completed'`,
      scope.projectId ? eq(tasks.projectId, scope.projectId) : undefined,
      scope.taskNumber ? eq(tasks.taskNumber, scope.taskNumber) : undefined,
      text.trim() ? or(
        ...(numbers.length ? [inArray(tasks.taskNumber, numbers)] : []),
        ...words.map((word) => or(sql`${tasks.title} ILIKE ${`%${word}%`}`, sql`${projects.name} ILIKE ${`%${word}%`}`)),
        ...(!numbers.length && !words.length ? [sql`false`] : []),
      ) : undefined))
    .orderBy(desc(relevance), desc(tasks.updatedAt)).limit(200);
  const rank = (row: typeof rows[number]) =>
    (numbers.includes(row.task.taskNumber ?? -1) ? 1000 : 0) +
    ([row.projectName, row.projectKey].some((name) => name && text.toLowerCase().includes(name.toLowerCase())) ? 100 : 0) +
    words.filter((word) => row.task.title.toLowerCase().includes(word)).length;
  return rows.sort((a, b) => rank(b) - rank(a)).slice(0, scope.limit ?? 25).map(({ task, projectName, projectKey }) => ({
    id: task.id, title: task.title, projectId: task.projectId, projectName, projectKey, taskNumber: task.taskNumber,
    occurrenceId: task.currentOccurrenceId, completed: false,
    canComplete: !task.projectId || writable.includes(task.projectId),
  }));
}
