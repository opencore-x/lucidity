import { Alert } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TaskAgentRunSchema, type TaskAgentRun } from '@lucidity/shared';
import { apiClient } from '@/api/client';
import { API_URL } from '@/stores/envStore';

export const taskAgentRunTint = '#F4C653';

const active = (run: TaskAgentRun | null | undefined) =>
  run?.status === 'scheduled' || run?.status === 'queued' || run?.status === 'running';

function runLabel(run: TaskAgentRun, checkedAt: number) {
  switch (run.status) {
    case 'scheduled': return Date.parse(run.runAt) > checkedAt ? 'Scheduled' : 'Waiting to start';
    case 'queued': return 'Queued';
    case 'running': return 'Running';
    case 'completed': return 'Completed';
    case 'failed': return 'Needs attention';
    case 'cancelled': return 'Cancelled';
  }
}

export function useTaskAgentRun(taskId: string | undefined) {
  const { userId } = useAuth();
  const cache = useQueryClient();
  const key = ['task-agent-run', API_URL, userId, taskId] as const;
  const path = `/api/task-agent-runs/task/${taskId}`;
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => TaskAgentRunSchema.nullable().parse(await apiClient(path, { signal })),
    enabled: !!userId && !!taskId,
    refetchInterval: query => active(query.state.data) ? 15_000 : false,
    retry: false,
  });
  const run = query.data;
  const statusLabel = run ? runLabel(run, query.dataUpdatedAt) : undefined;

  const cancel = async () => {
    try {
      const next = TaskAgentRunSchema.parse(await apiClient(`${path}/cancel`, { method: 'POST' }));
      cache.setQueryData(key, next);
    } catch (error) {
      void query.refetch();
      Alert.alert('Could not cancel', error instanceof Error ? error.message : 'Try again.');
    }
  };

  return {
    run, highlighted: active(run), checking: query.isPending && query.fetchStatus === 'fetching',
    label: statusLabel ? `Agent run, ${statusLabel}` : 'Work on task with Lucid',
    open: (openWorktree: (run: TaskAgentRun) => void) => {
      if (!run || !statusLabel) return false;
      if (run.status === 'running' || run.status === 'completed') openWorktree(run);
      else if (run.status === 'scheduled' || run.status === 'queued') {
        Alert.alert(statusLabel, new Date(run.runAt).toLocaleString(), [
          { text: 'Close', style: 'cancel' },
          { text: 'Cancel run', style: 'destructive', onPress: () => void cancel() },
        ]);
      } else if (run.status === 'failed') {
        Alert.alert(statusLabel, 'Review the worktree for the agent run.', [
          { text: 'Close', style: 'cancel' },
          { text: 'Open worktree', onPress: () => openWorktree(run) },
        ]);
      } else Alert.alert(statusLabel);
      return true;
    },
  };
}
