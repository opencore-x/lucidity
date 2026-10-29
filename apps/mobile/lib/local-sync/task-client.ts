import { apiClient } from '../../api/client';
import {
  CreateTaskSchema,
  createCaptureContext,
  displayTaskDueDate,
  type CreateTask,
  type UpdateTask,
  type UpdateOccurrence,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import type { TasksApi, TaskFilter } from '../../api/tasks';
import type { ProjectsApi } from '../../api/projects';
import type { MilestonesApi, MilestoneProgress } from '../../api/milestones';
import { deviceTimeZone, localCalendarDate } from '../recurrenceDisplay';
import { withTaskRuntime, type TaskRuntime } from './task-runtime';
import {
  saveTaskAction,
  saveProjectAction,
  saveMilestoneAction,
  saveTaskReorder,
} from './task-store';
import {
  taskFromRow,
  projectFromRow,
  milestoneFromRow,
  occurrenceFromRow,
} from './task-rows';
import * as queries from './task-queries';

async function rows(runtime: TaskRuntime, query: queries.LocalQuery) {
  runtime.assertActive();
  return runtime.database.getAll<Record<string, unknown>>(
    query.sql,
    query.parameters,
  );
}
async function task(runtime: TaskRuntime, id: string, includeTrash = false) {
  const row = (await rows(runtime, queries.taskQuery(id, includeTrash)))[0];
  if (!row) throw new Error('This task is not available on this device.');
  return taskFromRow(row);
}
async function save(
  runtime: TaskRuntime,
  action: Parameters<typeof saveTaskAction>[2],
) {
  runtime.assertActive();
  return (await saveTaskAction(runtime.database, runtime.userId, action)).task;
}
async function occurrenceIdentity(
  runtime: TaskRuntime,
  taskId: string,
  occurrenceId?: string,
) {
  if (!occurrenceId) return undefined;
  const row = (
    await rows(runtime, queries.taskOccurrenceQuery(taskId, occurrenceId))
  )[0];
  if (!row) throw new Error('This occurrence is not available on this device.');
  return { version: Number(row.version), ordinal: Number(row.ordinal) };
}
async function complete(
  runtime: TaskRuntime,
  id: string,
  state: 'pending' | 'completed',
  occurrenceId?: string,
) {
  const identity = await occurrenceIdentity(runtime, id, occurrenceId);
  return save(runtime, {
    kind: 'complete',
    taskId: id,
    state,
    occurrenceId,
    occurrenceIdentity: identity,
  });
}
function preparedCreate(data: CreateTask) {
  const next = { ...data, id: data.id ?? uuidv7() };
  if (next.recurringFrequency && next.dueDate) {
    next.recurrenceTimeZone ??= deviceTimeZone();
    next.recurrenceAnchor ??= localCalendarDate(
      new Date(next.dueDate as string | number | Date),
    );
    next.dueDate = new Date(`${next.recurrenceAnchor}T00:00:00Z`);
  }
  next.captureContext ??= createCaptureContext('app', next);
  return { ...CreateTaskSchema.parse(next), id: next.id };
}

/** Each call captures one account. All task surfaces, including deep links, use these reads. */
export const localTasksApi: TasksApi = {
  list: (filter: TaskFilter) =>
    withTaskRuntime(async (runtime) =>
      (await rows(runtime, queries.taskListQuery(filter))).map(taskFromRow),
    ),
  search: (query: string) =>
    withTaskRuntime(async (runtime) => ({
      tasks: (await rows(runtime, queries.taskSearchQuery(query))).map(
        taskFromRow,
      ),
    })),
  countsByProject: () =>
    withTaskRuntime(async (runtime) =>
      (await rows(runtime, queries.taskCountsByProjectQuery())).map((row) => ({
        projectId: row.projectId as string | null,
        total: Number(row.total),
        completed: Number(row.completed),
      })),
    ),
  get: (id: string) => withTaskRuntime((runtime) => task(runtime, id)),
  find: (id: string) =>
    withTaskRuntime(async (runtime) => {
      const row = (await rows(runtime, queries.taskQuery(id)))[0];
      return row ? taskFromRow(row) : null;
    }),
  trash: (offset = 0) =>
    withTaskRuntime(async (runtime) => {
      const found = await rows(runtime, queries.taskTrashQuery(offset));
      return {
        tasks: found.slice(0, 50).map(taskFromRow),
        hasMore: found.length > 50,
      };
    }),
  create: (data: CreateTask) =>
    withTaskRuntime((runtime) =>
      save(runtime, { kind: 'create', data: preparedCreate(data) }),
    ),
  update: (id: string, data: UpdateTask) =>
    withTaskRuntime(async (runtime) => {
      const current = await task(runtime, id);
      const next = { ...data };
      if (
        current.recurringFrequency &&
        next.status &&
        next.recurringFrequency !== null &&
        (next.status === 'completed' || current.status === 'completed')
      ) {
        if (
          Object.entries(next).some(
            ([key, value]) => key !== 'status' && value !== undefined,
          )
        )
          throw new Error(
            'Save other changes before completing this occurrence.',
          );
        if (!current.currentOccurrenceId)
          throw new Error('This occurrence is not available on this device.');
        return complete(
          runtime,
          id,
          next.status === 'completed' ? 'completed' : 'pending',
          current.currentOccurrenceId,
        );
      }
      if (next.recurringFrequency && !current.recurringFrequency) {
        next.recurrenceTimeZone ??= deviceTimeZone();
        const due = next.dueDate ?? displayTaskDueDate(current);
        if (due) next.recurrenceAnchor ??= localCalendarDate(new Date(due));
      }
      if (
        (current.recurringFrequency || next.recurringFrequency) &&
        next.dueDate
      ) {
        next.recurrenceAnchor ??= localCalendarDate(new Date(next.dueDate));
        next.dueDate = new Date(`${next.recurrenceAnchor}T00:00:00Z`);
      }
      return save(runtime, { kind: 'update', taskId: id, data: next });
    }),
  delete: (id: string) =>
    withTaskRuntime(async (runtime) => {
      await save(runtime, { kind: 'trash', taskId: id });
    }),
  // Permanent deletion always requires a live server confirmation, never an offline replay.
  deletePermanently: (confirmation: { id: string; deletionBatchId: string }) =>
    apiClient<{ deletedIds: string[] }>(`/api/tasks/${confirmation.id}/permanent`, {
      method: 'DELETE', body: JSON.stringify({ deletionBatchId: confirmation.deletionBatchId }),
    }),
  restore: (id: string) =>
    withTaskRuntime(async (runtime) => {
      const current = await task(runtime, id, true);
      if (!current.deletionBatchId)
        throw new Error('This task is no longer in Trash.');
      return restore(runtime, id, current.deletionBatchId);
    }),
  complete: (
    id: string,
    state: 'pending' | 'completed',
    occurrenceId?: string,
  ) => withTaskRuntime((runtime) => complete(runtime, id, state, occurrenceId)),
  occurrences: (id: string, offset = 0) =>
    withTaskRuntime(async (runtime) => {
      const found = await rows(
        runtime,
        queries.taskOccurrencesQuery(id, offset),
      );
      return {
        occurrences: found.slice(0, 50).map(occurrenceFromRow),
        hasMore: found.length > 50,
      };
    }),
  occurrence: (id: string, occurrenceId: string) =>
    withTaskRuntime(async (runtime) => {
      const row = (
        await rows(runtime, queries.taskOccurrenceQuery(id, occurrenceId))
      )[0];
      if (!row)
        throw new Error('This occurrence is not available on this device.');
      return occurrenceFromRow(row);
    }),
  updateOccurrence: (
    id: string,
    occurrenceId: string,
    data: UpdateOccurrence,
  ) =>
    withTaskRuntime(async (runtime) => {
      const identity = await occurrenceIdentity(runtime, id, occurrenceId);
      const saved = await save(runtime, {
        kind: 'occurrence',
        taskId: id,
        occurrenceId,
        occurrenceIdentity: identity,
        data,
      });
      const row = (
        await rows(runtime, queries.taskOccurrenceQuery(id, occurrenceId))
      )[0];
      if (!row) throw new Error('This occurrence is no longer available.');
      return { task: saved, occurrence: occurrenceFromRow(row) };
    }),
  reorder: (taskIds: string[]) =>
    withTaskRuntime((runtime) =>
      saveTaskReorder(runtime.database, runtime.userId, taskIds),
    ),
};

async function restore(
  runtime: TaskRuntime,
  id: string,
  deletionBatchId: string,
) {
  const deleted = await runtime.database.getAll<{ id: string }>(
    'SELECT id FROM tasks WHERE deletion_batch_id = ?',
    [deletionBatchId],
  );
  const saved = await save(runtime, {
    kind: 'restore',
    taskId: id,
    deletionBatchId,
  });
  const restored = await Promise.all(
    deleted.map(async (row) => {
      const value = await task(runtime, row.id, true);
      return value.deletedAt ? null : value;
    }),
  );
  const tasks = restored.filter((value) => value !== null);
  return { task: saved, tasks, restoredIds: tasks.map((value) => value.id) };
}
export const trashLocalTask = (id: string) =>
  withTaskRuntime(async (runtime) => {
    const result = await saveTaskAction(runtime.database, runtime.userId, {
      kind: 'trash',
      taskId: id,
    });
    const deleted = await runtime.database.getAll<{id: string}>(
      'SELECT id FROM tasks WHERE deletion_batch_id = ?', [result.operationId],
    );
    return {...result, deletedIds: deleted.map((row) => row.id)};
  });
export const restoreLocalDeletion = (id: string, deletionBatchId: string) =>
  withTaskRuntime((runtime) => restore(runtime, id, deletionBatchId));

export const localProjectsApi: Pick<ProjectsApi, 'list' | 'get' | 'create'> = {
  list: () =>
    withTaskRuntime(async (runtime) =>
      (await rows(runtime, queries.projectsQuery())).map(projectFromRow),
    ),
  get: (id: string) =>
    withTaskRuntime(async (runtime) => {
      const row = (await rows(runtime, queries.projectQuery(id)))[0];
      if (!row)
        throw new Error('This project is not available on this device.');
      return projectFromRow(row);
    }),
  create: (data) =>
    withTaskRuntime(
      async (runtime) =>
        (
          await saveProjectAction(runtime.database, runtime.userId, {
            kind: 'create_project',
            data: {
              ...data,
              isArchived: data.isArchived ?? false,
              aiReviewDepth: data.aiReviewDepth ?? 'light',
              id: uuidv7(),
            },
          })
        ).project,
    ),
};
export const localMilestonesApi: Pick<
  MilestonesApi,
  'list' | 'get' | 'progress' | 'create'
> = {
  list: (projectId?: string) =>
    withTaskRuntime(async (runtime) =>
      (await rows(runtime, queries.milestonesQuery(projectId))).map(
        milestoneFromRow,
      ),
    ),
  get: (id: string) =>
    withTaskRuntime(async (runtime) => {
      const row = (await rows(runtime, queries.milestoneQuery(id)))[0];
      if (!row)
        throw new Error('This milestone is not available on this device.');
      return milestoneFromRow(row);
    }),
  progress: (id: string) =>
    withTaskRuntime(
      async (runtime) =>
        (
          await rows(runtime, queries.milestoneProgressQuery(id))
        )[0] as unknown as MilestoneProgress,
    ),
  create: (data) =>
    withTaskRuntime(
      async (runtime) =>
        (
          await saveMilestoneAction(runtime.database, runtime.userId, {
            kind: 'create_milestone',
            data: { ...data, id: uuidv7() },
          })
        ).milestone,
    ),
};
