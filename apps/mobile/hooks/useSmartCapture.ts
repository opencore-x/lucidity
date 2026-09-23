import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@clerk/clerk-expo';
import type { SmartCaptureReview, Task } from '@lucidity/shared';
import { apiClient, apiFetch } from '@/api/client';
import { tasksApi } from '@/api/tasks';
import { invalidateTasks, patchTasks } from './taskCache';

export function useSmartCapture(
  task: Task,
  onUpdated: (task: Task) => void,
  onOpen: (task: Task) => void,
) {
  const { userId } = useAuth();
  const cache = useQueryClient();
  const key = ['smart-capture', userId, task.id, task.captureRevision] as const;
  const query = useQuery({
    queryKey: key,
    enabled: !!userId && task.userId !== 'temp-user',
    queryFn: async ({ signal }) => {
      const response = await apiFetch(`/api/tasks/${task.id}/analysis`, {
        signal,
      });
      // Older servers and a just-deleted task have no smart capture result.
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Could not load smart suggestions.');
      return response.json() as Promise<SmartCaptureReview | null>;
    },
    retry: false,
    refetchInterval: (q) =>
      q.state.dataUpdateCount < 30 &&
      typeof q.state.data?.pollAfterMs === 'number'
        ? q.state.data.pollAfterMs
        : false,
  });
  const decide = useMutation({
    mutationFn: (action: 'apply' | 'dismiss' | 'undo' | 'acknowledge') =>
      apiClient<Task>(`/api/tasks/${task.id}/analysis`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      }),
    onSuccess: (updated) => {
      patchTasks(cache, (rows) =>
        rows.map((row) => (row.id === updated.id ? updated : row)),
      );
      onUpdated(updated);
    },
    onSettled: () => {
      void cache.invalidateQueries({
        queryKey: ['smart-capture', userId, task.id],
      });
      void invalidateTasks(cache);
    },
  });
  const open = useMutation({
    mutationFn: async () => {
      const id = query.data?.duplicate?.id;
      if (id) onOpen(await tasksApi.get(id));
    },
  });
  const data = query.data;
  const visible =
    data &&
    (data.status === 'applied' ||
      data.message ||
      (data.status === 'ready' &&
        (data.date || data.project || data.duplicate)));
  return {
    data,
    visible: !!visible,
    decide,
    open,
    busy: decide.isPending || open.isPending,
    error: decide.error?.message ?? open.error?.message ?? null,
  };
}
