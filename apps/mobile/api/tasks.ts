import { taskSyncEnabled } from '../lib/local-sync/task-config';
import { localTasksApi } from '../lib/local-sync/task-client';
import { apiClient, apiFetch } from './client';
import type { Task, CreateTask, UpdateTask, TaskOccurrence, UpdateOccurrence } from '@lucidity/shared';

type TaskListResponse = { tasks: Task[]; total: number; hasMore: boolean };

/**
 * Which tasks to load. Every screen names a scope; there is deliberately no way to ask for
 * the whole table any more, because doing that on every screen is what made this slow.
 *
 * `projectId: null` is the Inbox and a string is that project. `limit` takes a single page
 * of that size instead of walking every page, for the screens that want a top-N.
 */
export type TaskFilter = {
  projectId?: string | null;
  /** Only tasks on this milestone. */
  milestoneId?: string;
  /** Exclude subtasks. */
  rootOnly?: boolean;
  /** Exclude completed tasks. */
  open?: boolean;
  /** Only tasks due at or before this instant. */
  dueBefore?: Date;
  /** Order by most recently updated instead of by manual position. */
  recent?: boolean;
  /** Take one page of this size rather than every page. */
  limit?: number;
};

function scopeParams(filter: TaskFilter): string {
  const parts: string[] = [];
  if (filter.projectId !== undefined) {
    parts.push(`project_id=${encodeURIComponent(filter.projectId ?? 'none')}`);
  }
  if (filter.milestoneId) parts.push(`milestone_id=${encodeURIComponent(filter.milestoneId)}`);
  if (filter.rootOnly) parts.push('root_only=true');
  if (filter.open) parts.push('open=true');
  if (filter.dueBefore) {
    parts.push(`due_before=${encodeURIComponent(filter.dueBefore.toISOString())}`);
  }
  if (filter.recent) parts.push('sort_by=updated_desc');
  return parts.length > 0 ? `&${parts.join('&')}` : '';
}

const remoteTasksApi = {
  list: async (filter: TaskFilter): Promise<Task[]> => {
    const scope = scopeParams(filter);
    // A `limit` means the caller wants a top-N and one request answers it. Otherwise walk
    // the pages, which is bounded now that every caller names a scope: the largest is one
    // project, not the table.
    const page = Math.min(filter.limit ?? 200, 200);
    let offset = 0;
    let allTasks: Task[] = [];
    let hasMore = true;

    while (hasMore) {
      const res = await apiClient<TaskListResponse>(
        `/api/tasks?limit=${page}&offset=${offset}${scope}`,
      );
      allTasks = allTasks.concat(res.tasks);
      hasMore = filter.limit === undefined && res.hasMore;
      offset += page;
    }

    return allTasks;
  },

  search: (q: string) =>
    apiClient<{ tasks: Task[] }>(`/api/search?q=${encodeURIComponent(q)}`),

  countsByProject: () =>
    apiClient<{ projectId: string | null; total: number; completed: number }[]>(
      '/api/tasks/counts-by-project',
    ),

  get: (id: string) => apiClient<Task>(`/api/tasks/${id}`),

  trash: (offset = 0) => apiClient<{ tasks: Task[]; hasMore: boolean }>(`/api/tasks/trash?offset=${offset}`),

  deletePermanently: (confirmation: { id: string; deletionBatchId: string }) => apiClient<{ deletedIds: string[] }>(
    `/api/tasks/${confirmation.id}/permanent`, { method: 'DELETE', body: JSON.stringify({ deletionBatchId: confirmation.deletionBatchId }) }),

  restore: (id: string) => apiClient<{ task: Task; restoredIds: string[]; tasks: Task[] }>(
    `/api/tasks/${id}/restore`, { method: 'POST' }),

  /** Like `get`, but a task that has been deleted is `null` rather than an error. */
  find: async (id: string): Promise<Task | null> => {
    const response = await apiFetch(`/api/tasks/${id}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`API Error: ${response.status}`);
    return response.json() as Promise<Task>;
  },

  create: (data: CreateTask) =>
    apiClient<Task>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ ...data, captureContext: data.captureContext ?? {
        capturedAt: new Date().toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, source: 'app',
      } }),
    }),

  update: (id: string, data: UpdateTask) =>
    apiClient<Task>(`/api/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    apiClient<void>(`/api/tasks/${id}`, { method: 'DELETE' }),

  complete: (id: string, state: 'pending' | 'completed', occurrenceId?: string) =>
    apiClient<Task>(`/api/tasks/${id}/complete`, { method: 'PATCH', body: JSON.stringify({ state, occurrenceId }) }),

  occurrences: (id: string, offset = 0) => apiClient<{ occurrences: TaskOccurrence[]; hasMore: boolean }>(
    `/api/tasks/${id}/occurrences?offset=${offset}`),
  occurrence: (id: string, occurrenceId: string) => apiClient<TaskOccurrence>(`/api/tasks/${id}/occurrences/${occurrenceId}`),

  updateOccurrence: (id: string, occurrenceId: string, data: UpdateOccurrence) =>
    apiClient<{ task: Task; occurrence: TaskOccurrence }>(`/api/tasks/${id}/occurrences/${occurrenceId}`, {
      method: 'PATCH', body: JSON.stringify(data),
    }),

  reorder: (taskIds: string[]) =>
    apiClient<{ updated: number }>('/api/tasks/reorder', {
      method: 'PATCH',
      body: JSON.stringify({ taskIds }),
    }),
};

export const tasksApi: typeof remoteTasksApi = taskSyncEnabled ? localTasksApi : remoteTasksApi;
export type TasksApi = typeof remoteTasksApi;
