import { sql, tasks, and, eq, inArray } from '@lucidity/db';
import { db } from './db.js';
import { accessibleProjectIds, taskAccessCondition, assertTaskAccess } from './authz.js';
import { forbiddenError, notFoundError, badRequestError } from './errors.js';

export async function assertValidParent(taskId: string, parentId: string, projectId: string | null, userId: string) {
  const [parent] = await db.select().from(tasks).where(eq(tasks.id, parentId));
  if (!parent) throw notFoundError('Parent task not found');
  await assertTaskAccess(userId, parent, 'write');
  if (parent.projectId !== projectId) throw badRequestError('A subtask must belong to its parent’s project');
  const ancestors = await db.execute(sql`WITH RECURSIVE ancestors AS (
    SELECT id, parent_task_id FROM tasks WHERE id = ${parentId}::uuid
    UNION SELECT t.id, t.parent_task_id FROM tasks t JOIN ancestors a ON t.id = a.parent_task_id
  ) SELECT id FROM ancestors WHERE id = ${taskId}::uuid`);
  if (ancestors.rows.length) throw badRequestError('A task cannot be its own ancestor');
}

/** A parent action must not bypass private-request or cross-project subtask access. */
export async function assertTaskTreeWrite(id: string, userId: string): Promise<void> {
  const subtree = await db.execute(sql`WITH RECURSIVE subtree AS (
    SELECT id FROM tasks WHERE id = ${id}::uuid AND deleted_at IS NULL
    UNION SELECT t.id FROM tasks t JOIN subtree s ON t.parent_task_id = s.id WHERE t.deleted_at IS NULL
  ) SELECT id FROM subtree`);
  const ids = subtree.rows.map((row) => String(row.id));
  const writable = await accessibleProjectIds(userId, 'write');
  const authorized = ids.length ? await db.select({ id: tasks.id }).from(tasks).where(and(
    inArray(tasks.id, ids), taskAccessCondition(userId, writable),
  )) : [];
  if (authorized.length !== ids.length) throw forbiddenError('You cannot change every subtask in this task.');
}
