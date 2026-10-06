import type { Transaction } from '@powersync/common';
import type { Task } from '@lucidity/shared';
import { columnsFor, taskFromRow } from './task-rows';
import { taskColumns } from './task-schema';
import { projectQuery } from './task-queries';

export async function writeRow(
  tx: Transaction,
  table: string,
  columns: Record<string, unknown>,
  values: Record<string, unknown>,
  metadata: string,
  insert = false,
) {
  const entries = columnsFor(values, columns).filter(
    ([key]) => insert || key !== 'id',
  );
  if (insert)
    await tx.execute(
      `INSERT INTO ${table} (${entries.map(([key]) => key).join(',')}, _metadata) VALUES (${entries.map(() => '?').join(',')}, ?)`,
      [...entries.map(([, value]) => value), metadata],
    );
  else
    await tx.execute(
      `UPDATE ${table} SET ${[...entries.map(([key]) => `${key} = ?`), '_metadata = ?'].join(',')} WHERE id = ?`,
      [...entries.map(([, value]) => value), metadata, values.id],
    );
}
export const writeTask = (
  tx: Transaction,
  task: Task,
  metadata: string,
  insert = false,
) => writeRow(tx, 'tasks', taskColumns, task, metadata, insert);

export async function getLocalTask(tx: Transaction, id: string): Promise<Task> {
  const row = await tx.getOptional<Record<string, unknown>>(
    'SELECT * FROM tasks WHERE id = ?',
    [id],
  );
  if (!row) throw new Error('This task is not saved on the device yet.');
  return taskFromRow(row);
}

export async function assertProjectWrite(
  tx: Transaction,
  projectId: string | null,
) {
  if (!projectId) return;
  const query = projectQuery(projectId);
  const project = await tx.getOptional<{ user_access: string | null }>(
    query.sql,
    query.parameters,
  );
  if (!project) throw new Error('This project is not saved on the device yet.');
  if (project.user_access === 'view')
    throw new Error('This project is read-only.');
}
export async function assertTaskWrite(
  tx: Transaction,
  task: Task,
  userId: string,
) {
  await assertProjectWrite(tx, task.projectId);
  if (!task.projectId && task.userId !== userId)
    throw new Error('This task belongs to another account.');
}
export async function assertParent(
  tx: Transaction,
  taskId: string,
  parentId: string | null,
  projectId: string | null,
  userId: string,
) {
  if (!parentId) return;
  const parent = await getLocalTask(tx, parentId);
  if (parent.deletedAt) throw new Error('Restore the parent task first.');
  await assertTaskWrite(tx, parent, userId);
  if (parent.projectId !== projectId)
    throw new Error('A subtask must belong to its parent’s project.');
  const cycle = await tx.getOptional(
    `WITH RECURSIVE ancestors AS (
    SELECT id, parent_task_id FROM tasks WHERE id = ? UNION
    SELECT t.id, t.parent_task_id FROM tasks t JOIN ancestors a ON t.id = a.parent_task_id
  ) SELECT id FROM ancestors WHERE id = ?`,
    [parentId, taskId],
  );
  if (cycle) throw new Error('A task cannot be its own ancestor.');
}

/** UNION also bounds traversal if old data contains a cycle. */
export async function liveSubtree(
  tx: Transaction,
  id: string,
): Promise<Task[]> {
  const rows = await tx.getAll<Record<string, unknown>>(
    `WITH RECURSIVE subtree AS (
    SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL UNION
    SELECT t.id FROM tasks t JOIN subtree s ON t.parent_task_id = s.id WHERE t.deleted_at IS NULL
  ) SELECT tasks.* FROM tasks JOIN subtree ON tasks.id = subtree.id`,
    [id],
  );
  return rows.map(taskFromRow);
}

export async function transferTask(
  tx: Transaction,
  old: Task,
  next: Task,
): Promise<Task> {
  if (old.projectId === next.projectId) return next;
  const previousIdentifiers = [...old.previousIdentifiers];
  if (old.projectId && old.taskNumber !== null) {
    const project = await tx.getOptional<{ key: string | null }>(
      'SELECT key FROM projects WHERE id = ?',
      [old.projectId],
    );
    const alias = project?.key ? `${project.key}-${old.taskNumber}` : null;
    if (alias && !previousIdentifiers.includes(alias))
      previousIdentifiers.push(alias);
  }
  let milestoneId = next.milestoneId;
  if (
    milestoneId &&
    !(await tx.getOptional(
      'SELECT id FROM milestones WHERE id = ? AND project_id IS ?',
      [milestoneId, next.projectId],
    ))
  )
    milestoneId = null;
  let parentTaskId = next.parentTaskId;
  if (parentTaskId) {
    const parent = await tx.getOptional<{ project_id: string | null }>(
      'SELECT project_id FROM tasks WHERE id = ?',
      [parentTaskId],
    );
    if (parent && parent.project_id !== next.projectId) parentTaskId = null;
  }
  const assigneeId =
    old.assigneeId === next.assigneeId ? null : next.assigneeId;
  return {
    ...next,
    taskNumber: null,
    previousIdentifiers,
    milestoneId,
    parentTaskId,
    assigneeId,
    assignee:
      assigneeId && next.assignee?.id === assigneeId ? next.assignee : null,
  };
}
