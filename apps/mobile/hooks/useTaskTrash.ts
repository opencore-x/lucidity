import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { tasksApi } from '@/api/tasks';
import { invalidateTasks } from './taskCache';
import { cancelTaskReminder, scheduleTaskReminder } from '@/lib/notifications';
import { Alert } from 'react-native';

export function useTaskTrash() {
  const cache = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: ['task-trash'], initialPageParam: 0,
    queryFn: ({ pageParam }) => tasksApi.trash(pageParam),
    getNextPageParam: (page, pages) => page.hasMore ? pages.reduce((n, p) => n + p.tasks.length, 0) : undefined,
  });
  const restore = useMutation({
    networkMode: taskSyncEnabled ? 'always' : 'online',
    mutationFn: tasksApi.restore,
    onSuccess: async (result) => {
      await Promise.all(result.tasks.map(async (task) => {
        await cancelTaskReminder(task.id);
        if (task.status !== 'completed' && task.reminderAt && new Date(task.reminderAt).getTime() > Date.now()) {
          await scheduleTaskReminder(task.id, task.title, new Date(task.reminderAt));
        }
      })).catch(() => Alert.alert('Task restored', 'A reminder couldn’t be scheduled on this device.'));
    },
    onSettled: async () => {
      await Promise.all([invalidateTasks(cache), cache.invalidateQueries({ queryKey: ['task-trash'] })]);
    },
  });
  return { query, restore };
}
