import type { TaskFilter } from '../../api/tasks';

export type LocalQuery = { sql: string; parameters: unknown[] };

const taskSelect = `SELECT t.*,
  (SELECT COUNT(*) FROM tasks child WHERE child.parent_task_id = t.id AND child.deleted_at IS NULL) AS subtask_total,
  (SELECT COUNT(*) FROM tasks child WHERE child.parent_task_id = t.id AND child.deleted_at IS NULL AND child.status = 'completed') AS subtask_completed
  FROM tasks t`;
const ordered = 't.position ASC NULLS FIRST, t.created_at DESC, t.id';
const clamp = (value: number, maximum: number) =>
  Math.min(maximum, Math.max(0, Math.floor(value)));

export function taskListQuery(
  filter: TaskFilter & { parentTaskId?: string; dueAfter?: Date } = {},
): LocalQuery {
  const where = ['t.deleted_at IS NULL'];
  const parameters: unknown[] = [];
  if (filter.projectId !== undefined) {
    where.push('t.project_id IS ?');
    parameters.push(filter.projectId);
  }
  if (filter.milestoneId) {
    where.push('t.milestone_id = ?');
    parameters.push(filter.milestoneId);
  }
  if (filter.parentTaskId) {
    where.push('t.parent_task_id = ?');
    parameters.push(filter.parentTaskId);
  }
  if (filter.rootOnly) where.push('t.parent_task_id IS NULL');
  if (filter.open) where.push("t.status <> 'completed'");
  if (filter.dueBefore) {
    where.push('julianday(t.due_date) <= julianday(?)');
    parameters.push(filter.dueBefore.toISOString());
  }
  if (filter.dueAfter) {
    where.push('julianday(t.due_date) >= julianday(?)');
    parameters.push(filter.dueAfter.toISOString());
  }
  const limit = filter.limit === undefined ? '' : ' LIMIT ?';
  if (filter.limit !== undefined) parameters.push(clamp(filter.limit, 10_000));
  return {
    sql: `${taskSelect} WHERE ${where.join(' AND ')} ORDER BY ${filter.recent ? 'julianday(t.updated_at) DESC, t.id' : ordered}${limit}`,
    parameters,
  };
}
export function taskQuery(id: string, includeTrash = false): LocalQuery {
  return {
    sql: `${taskSelect} WHERE t.id = ?${includeTrash ? '' : ' AND t.deleted_at IS NULL'}`,
    parameters: [id],
  };
}
export function taskSearchQuery(query: string): LocalQuery {
  const search = `%${query.trim().replace(/[\\%_]/g, '\\$&')}%`;
  return {
    sql: `${taskSelect} WHERE t.deleted_at IS NULL AND ? <> '' AND
    (t.title LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\' OR CAST(t.task_number AS TEXT) LIKE ? ESCAPE '\\')
    ORDER BY t.created_at DESC, t.id LIMIT 50`,
    parameters: [query.trim(), search, search, search],
  };
}
export function taskTrashQuery(offset = 0, now = new Date()): LocalQuery {
  return {
    sql: `${taskSelect} WHERE t.deleted_at IS NOT NULL AND julianday(t.deleted_at) > julianday(?) - 30
    ORDER BY julianday(t.deleted_at) DESC, t.id LIMIT 51 OFFSET ?`,
    parameters: [now.toISOString(), clamp(offset, Number.MAX_SAFE_INTEGER)],
  };
}
export function taskOccurrencesQuery(taskId: string, offset = 0): LocalQuery {
  return {
    sql: 'SELECT * FROM task_occurrences WHERE task_id = ? ORDER BY scheduled_date DESC, id DESC LIMIT 51 OFFSET ?',
    parameters: [taskId, clamp(offset, Number.MAX_SAFE_INTEGER)],
  };
}
export function taskOccurrenceQuery(taskId: string, id: string): LocalQuery {
  return {
    sql: 'SELECT * FROM task_occurrences WHERE task_id = ? AND id = ?',
    parameters: [taskId, id],
  };
}
export function projectsQuery(): LocalQuery {
  return {
    sql: 'SELECT p.*, coalesce(a.user_access, p.user_access) AS user_access FROM projects p LEFT JOIN project_access a ON a.id = p.id ORDER BY p.created_at DESC, p.id',
    parameters: [],
  };
}
export function projectQuery(id: string): LocalQuery {
  return {
    sql: 'SELECT p.*, coalesce(a.user_access, p.user_access) AS user_access FROM projects p LEFT JOIN project_access a ON a.id = p.id WHERE p.id = ?',
    parameters: [id],
  };
}
export function milestonesQuery(projectId?: string): LocalQuery {
  return {
    sql: `SELECT * FROM milestones${projectId ? ' WHERE project_id = ?' : ''} ORDER BY due_date ASC NULLS LAST, created_at DESC, id`,
    parameters: projectId ? [projectId] : [],
  };
}
export function milestoneQuery(id: string): LocalQuery {
  return { sql: 'SELECT * FROM milestones WHERE id = ?', parameters: [id] };
}
export function taskCountsByProjectQuery(): LocalQuery {
  return {
    sql: `SELECT project_id AS projectId, COUNT(*) AS total, SUM(status = 'completed') AS completed
    FROM tasks WHERE deleted_at IS NULL AND parent_task_id IS NULL GROUP BY project_id`,
    parameters: [],
  };
}
export function milestoneProgressQuery(id: string): LocalQuery {
  return {
    sql: `SELECT ? AS milestoneId, COUNT(*) AS total,
    coalesce(SUM(status = 'completed'), 0) AS completed,
    coalesce(SUM(status = 'pending'), 0) AS pending,
    coalesce(SUM(status = 'in_progress'), 0) AS inProgress,
    coalesce(SUM(status = 'blocked'), 0) AS blocked,
    coalesce(SUM(status = 'deferred'), 0) AS deferred,
    CASE WHEN COUNT(*) = 0 THEN 0 ELSE ROUND(100.0 * SUM(status = 'completed') / COUNT(*)) END AS percent
    FROM tasks WHERE deleted_at IS NULL AND milestone_id = ?`,
    parameters: [id, id],
  };
}
