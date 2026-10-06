import type { TaskFilter } from '../../api/tasks';
import { occurrenceProjection } from './task-occurrence-source';

export type LocalQuery = { sql: string; parameters: unknown[] };

const taskProjection = `WITH ${occurrenceProjection}, projected_tasks AS NOT MATERIALIZED (
    SELECT base.*, chosen.id AS local_occurrence_id,
      chosen.due_date AS local_occurrence_due, chosen.one_time_reminder_at AS local_occurrence_reminder,
      CASE WHEN chosen.id IS NOT NULL AND chosen.id IS NOT base.current_occurrence_id THEN 'pending' ELSE base.status END AS effective_status,
      coalesce(chosen.due_date || 'T00:00:00Z', base.due_date) AS effective_due
    FROM tasks base
    LEFT JOIN task_recurrence_clock clock ON clock.id = base.recurrence_time_zone
    LEFT JOIN occurrence_rows chosen ON chosen.id = (
      SELECT candidate.id FROM occurrence_rows candidate
      WHERE candidate.task_id = base.id AND candidate.version = base.recurrence_version
        AND candidate.state = 'pending' AND candidate.due_date >= coalesce(clock.today, date('now'))
        AND base.recurring_frequency IS NOT NULL AND base.deleted_at IS NULL
      ORDER BY candidate.due_date, candidate.ordinal, candidate.id LIMIT 1
    )
  )`;
const taskSelect = `${taskProjection} SELECT t.*,
  (SELECT COUNT(*) FROM tasks child WHERE child.parent_task_id = t.id AND child.deleted_at IS NULL) AS subtask_total,
  (SELECT COUNT(*) FROM projected_tasks child WHERE child.parent_task_id = t.id AND child.deleted_at IS NULL AND child.effective_status = 'completed') AS subtask_completed
  FROM projected_tasks t`;
const due = 't.effective_due';
const status = 't.effective_status';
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
  if (filter.open) where.push(`(${status}) <> 'completed'`);
  if (filter.dueBefore) {
    where.push(`julianday(${due}) <= julianday(?)`);
    parameters.push(filter.dueBefore.toISOString());
  }
  if (filter.dueAfter) {
    where.push(`julianday(${due}) >= julianday(?)`);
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
    sql: `${taskProjection} SELECT occurrence_rows.* FROM occurrence_rows JOIN projected_tasks task ON task.id = occurrence_rows.task_id
      WHERE task_id = ? ORDER BY occurrence_rows.id = coalesce(task.local_occurrence_id, task.current_occurrence_id) DESC, scheduled_date DESC, occurrence_rows.id DESC LIMIT 51 OFFSET ?`,
    parameters: [taskId, clamp(offset, Number.MAX_SAFE_INTEGER)],
  };
}
export function taskOccurrenceQuery(taskId: string, id: string): LocalQuery {
  return {
    sql: `WITH ${occurrenceProjection} SELECT * FROM occurrence_rows WHERE task_id = ? AND (id = ? OR (version, ordinal) IN (SELECT version, ordinal FROM task_occurrence_aliases WHERE id = ? AND task_id = ?)) ORDER BY id = ? DESC LIMIT 1`,
    parameters: [taskId, id, id, taskId, id],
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
    sql: `${taskProjection} SELECT project_id AS projectId, COUNT(*) AS total, SUM(effective_status = 'completed') AS completed
    FROM projected_tasks WHERE deleted_at IS NULL AND parent_task_id IS NULL GROUP BY project_id`,
    parameters: [],
  };
}
export function milestoneProgressQuery(id: string): LocalQuery {
  return {
    sql: `${taskProjection} SELECT ? AS milestoneId, COUNT(*) AS total,
    coalesce(SUM(effective_status = 'completed'), 0) AS completed,
    coalesce(SUM(effective_status = 'pending'), 0) AS pending,
    coalesce(SUM(effective_status = 'in_progress'), 0) AS inProgress,
    coalesce(SUM(effective_status = 'blocked'), 0) AS blocked,
    coalesce(SUM(effective_status = 'deferred'), 0) AS deferred,
    CASE WHEN COUNT(*) = 0 THEN 0 ELSE ROUND(100.0 * SUM(effective_status = 'completed') / COUNT(*)) END AS percent
    FROM projected_tasks WHERE deleted_at IS NULL AND milestone_id = ?`,
    parameters: [id, id],
  };
}

/** Count intents, including unsupported entries, rather than the number of rows in a cascade. */
export function pendingTaskCommandsQuery(): LocalQuery {
  return {
    sql: `SELECT COUNT(DISTINCT coalesce(CASE WHEN json_valid(json_extract(data, '$.metadata'))
    THEN json_extract(json_extract(data, '$.metadata'), '$.operationId') END, 'crud:' || id)) AS count FROM ps_crud`,
    parameters: [],
  };
}
