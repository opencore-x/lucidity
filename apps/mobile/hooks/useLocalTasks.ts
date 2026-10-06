import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import type { CreateTask, Task, UpdateTask } from '@lucidity/shared';
import { tasksApi, type TaskFilter } from '@/api/tasks';
import { taskCompletion, type TaskCompletion } from '@/lib/taskCompletion';
import {
  cancelTaskReminder,
  reconcileSavedTaskReminder,
} from '@/lib/notifications';
import { useToastStore } from '@/stores/toastStore';
import { trashLocalTask } from '@/lib/local-sync/task-client';
import { captureTaskRuntime, withTaskRuntime, type TaskRuntime } from '@/lib/local-sync/task-runtime';
import { findTask, invalidateTasks, taskKey, taskListKey } from './taskCache';

const localOptions = { networkMode: 'always' as const, retry: false as const };
export function savedReminder(task: Task, explicit = false) {
  void reconcileSavedTaskReminder(task, explicit).catch(() =>
    Alert.alert(
      'Task saved',
      'Its reminder could not be updated on this device.',
    ),
  );
}
function useRefreshLocalTasks() {
  const cache = useQueryClient();
  return () => {
    void invalidateTasks(cache);
    void cache.invalidateQueries({ queryKey: ['milestoneProgress'] });
  };
}
export function useLocalTasks(
  filter: TaskFilter,
  options?: { enabled?: boolean },
) {
  return useQuery({
    ...localOptions,
    queryKey: taskListKey(filter),
    queryFn: () => tasksApi.list(filter),
    enabled: options?.enabled ?? true,
  });
}
export function useLocalCreateTask() {
  const refresh = useRefreshLocalTasks();
  return useMutation({
    ...localOptions,
    mutationFn: (data: CreateTask) => tasksApi.create(data),
    onSuccess: (task) => savedReminder(task, true),
    onSettled: refresh,
  });
}
export function useLocalUpdateTask() {
  const refresh = useRefreshLocalTasks();
  return useMutation({
    ...localOptions,
    mutationFn: ({ id, data }: { id: string; data: UpdateTask }) =>
      tasksApi.update(id, data),
    onSuccess: (task, { data }) =>
      savedReminder(task, 'reminderAt' in data || 'recurringReminder' in data),
    onError: (error) => Alert.alert('Couldn’t update this task', error.message),
    onSettled: refresh,
  });
}
export function useLocalToggleTask() {
  const cache = useQueryClient();
  const refresh = useRefreshLocalTasks();
  const mutation = useMutation({
    ...localOptions,
    mutationFn: (request: TaskCompletion & { runtime: TaskRuntime }) => {
      if (request.needsRefresh)
        throw new Error('This task is still opening. Please try again.');
      return withTaskRuntime(
        () => tasksApi.complete(request.id, request.state, request.occurrenceId),
        request.runtime,
      );
    },
    onSuccess: (task, request) => {
      savedReminder(task);
      if (request.occurrenceId && request.state === 'completed') {
        useToastStore.getState().showToast('Occurrence completed', () => {
          void withTaskRuntime(
            () => tasksApi.updateOccurrence(task.id, request.occurrenceId!, {
              state: 'pending',
            }),
            request.runtime,
          )
            .then(({ task: restored }) => {
              savedReminder(restored);
              refresh();
            })
            .catch((error: Error) =>
              Alert.alert('Couldn’t undo completion', error.message),
            );
        });
      }
    },
    onError: (error) => Alert.alert('Couldn’t update this task', error.message),
    onSettled: refresh,
  });
  const selected = (id: string) => ({
    ...taskCompletion(
      findTask(cache, id) ?? cache.getQueryData<Task>(taskKey(id)),
      id,
    ),
    runtime: captureTaskRuntime(),
  });
  return {
    ...mutation,
    mutate: (id: string) => mutation.mutate(selected(id)),
    mutateAsync: (id: string) => mutation.mutateAsync(selected(id)),
  };
}
export function useLocalDeleteTask() {
  const refresh = useRefreshLocalTasks();
  return useMutation({
    ...localOptions,
    mutationFn: async (id: string) => {
      const {deletedIds} = await trashLocalTask(id);
      void Promise.all(deletedIds.map(cancelTaskReminder)).catch(() =>
        Alert.alert('Task moved to Trash', 'A reminder could not be cancelled on this device.'),
      );
    },
    onError: (error) => Alert.alert('Couldn’t delete task', error.message),
    onSettled: refresh,
  });
}
export function useLocalReorderTasks() {
  const refresh = useRefreshLocalTasks();
  return useMutation({
    ...localOptions,
    mutationFn: tasksApi.reorder,
    onError: (error) => Alert.alert('Couldn’t reorder tasks', error.message),
    onSettled: refresh,
  });
}
export function useLocalProjectTaskCounts() {
  return useQuery({
    ...localOptions,
    queryKey: ['taskCounts', 'byProject'],
    queryFn: async () =>
      new Map(
        (await tasksApi.countsByProject()).map((row) => [
          row.projectId,
          { total: row.total, completed: row.completed },
        ]),
      ),
  });
}
export function useLocalTaskSearch(query: string) {
  const q = query.trim();
  return useQuery({
    ...localOptions,
    queryKey: ['taskSearch', q],
    queryFn: async () => (await tasksApi.search(q)).tasks,
    enabled: q.length > 0,
  });
}

export function useTaskDetail(id: string | undefined, enabled: boolean) {
  return useQuery({ ...localOptions, queryKey: taskKey(id ?? ""), queryFn: () => tasksApi.find(id!), enabled: !!id && enabled });
}
