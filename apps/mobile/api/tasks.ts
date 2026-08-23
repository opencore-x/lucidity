import { apiClient } from './client';
import type { Task, CreateTask, UpdateTask } from '@lucidity/shared';

type TaskListResponse = { tasks: Task[]; total: number; hasMore: boolean };

/**
 * Which tasks to load. `projectId: null` is the Inbox, a string is that project, and an
 * absent filter is every task you can read — which is a whole-table walk, so only the
 * screens that genuinely span projects should ask for it.
 */
export type TaskFilter = { projectId?: string | null };

function scopeParam(filter?: TaskFilter): string {
  if (!filter || filter.projectId === undefined) return '';
  return `&project_id=${encodeURIComponent(filter.projectId ?? 'none')}`;
}

export const tasksApi = {
  list: async (filter?: TaskFilter): Promise<Task[]> => {
    const limit = 200;
    const scope = scopeParam(filter);
    let offset = 0;
    let allTasks: Task[] = [];
    let hasMore = true;

    while (hasMore) {
      const res = await apiClient<TaskListResponse>(
        `/api/tasks?limit=${limit}&offset=${offset}${scope}`,
      );
      allTasks = allTasks.concat(res.tasks);
      hasMore = res.hasMore;
      offset += limit;
    }

    return allTasks;
  },

  get: (id: string) => apiClient<Task>(`/api/tasks/${id}`),

  create: (data: CreateTask) =>
    apiClient<Task>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: UpdateTask) =>
    apiClient<Task>(`/api/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    apiClient<void>(`/api/tasks/${id}`, { method: 'DELETE' }),

  toggleComplete: (id: string) =>
    apiClient<Task>(`/api/tasks/${id}/complete`, { method: 'PATCH' }),

  reorder: (taskIds: string[]) =>
    apiClient<{ updated: number }>('/api/tasks/reorder', {
      method: 'PATCH',
      body: JSON.stringify({ taskIds }),
    }),
};
