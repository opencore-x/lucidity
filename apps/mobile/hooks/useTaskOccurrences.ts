import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import { savedReminder } from './useLocalTasks';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import type { UpdateOccurrence } from '@lucidity/shared';
import { tasksApi } from '@/api/tasks';
import { invalidateTasks, patchTasks, taskKey } from './taskCache';
import { reconcileSavedTaskReminder } from '@/lib/notifications';

export function useTaskOccurrences(taskId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ['task-occurrences', taskId], initialPageParam: 0, enabled,
    queryFn: ({ pageParam }) => tasksApi.occurrences(taskId, pageParam),
    getNextPageParam: (page, pages) => page.hasMore ? pages.reduce((n, p) => n + p.occurrences.length, 0) : undefined,
  });
}

export function useUpdateOccurrence(taskId: string) {
  const cache = useQueryClient();
  return useMutation({
    networkMode: taskSyncEnabled ? 'always' : 'online',
    mutationFn: ({ occurrenceId, data }: { occurrenceId: string; data: UpdateOccurrence }) => tasksApi.updateOccurrence(taskId, occurrenceId, data),
    onSuccess: async ({ task }) => {
      if (taskSyncEnabled) { savedReminder(task); return; }
      patchTasks(cache, (rows) => rows.map((row) => row.id === task.id ? task : row));
      cache.setQueryData(taskKey(task.id), task);
      await reconcileSavedTaskReminder(task, false);
    },
    onError: (error) => Alert.alert('Couldn’t change this occurrence', error.message),
    onSettled: () => { void invalidateTasks(cache); void cache.invalidateQueries({ queryKey: ['task-occurrences', taskId] }); },
  });
}
