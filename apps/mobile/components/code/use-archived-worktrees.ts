import * as React from 'react';
import { useFocusEffect } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';

export function useArchivedWorktrees(repoId: string) {
  const availability = useComputerAvailability('workspaces');
  const account = useComputerStore((state) => state.account);
  const computerId = useComputerStore((state) => state.presence?.computer?.id);
  const cache = useQueryClient();
  const queryKey = ['archived-worktrees', account, computerId, repoId];
  const query = useQuery({
    queryKey,
    enabled: !!repoId && availability.canSend,
    retry: false,
    queryFn: async () => {
      const client = getSharedRoomClient();
      if (!client?.availability('workspaces').canSend)
        throw new Error('Connect your computer to load archived worktrees.');
      return client.workspaces({ action: 'list', repoId });
    },
  });
  const { refetch } = query;
  useFocusEffect(
    React.useCallback(() => {
      if (repoId && availability.canSend) void refetch();
    }, [repoId, availability.canSend, refetch])
  );
  const restoring = React.useRef(false);
  const [restoringId, setRestoringId] = React.useState<string>();
  const [restoreError, setRestoreError] = React.useState<string>();
  const [restored, setRestored] = React.useState(false);
  const restore = async (workerId: string) => {
    if (restoring.current) return;
    restoring.current = true;
    setRestoringId(workerId);
    setRestoreError(undefined);
    setRestored(false);
    try {
      await cache.cancelQueries({ queryKey });
      const client = getSharedRoomClient();
      const current = useComputerStore.getState();
      if (
        !client?.availability('workspaces').canSend ||
        current.account !== account ||
        current.presence?.computer?.id !== computerId
      )
        throw new Error('Reconnect this computer before restoring the worktree.');
      const snapshot = await client.workspaces({ action: 'restore', repoId, workerId });
      const worker = snapshot.workers.find(
        (item) => item.workerId === workerId && item.repoId === repoId
      );
      if (!worker || worker.state === 'archived')
        throw new Error('The computer did not restore this worktree.');
      const latest = useComputerStore.getState();
      if (
        client !== getSharedRoomClient() ||
        latest.account !== account ||
        latest.presence?.computer?.id !== computerId
      )
        return;
      cache.setQueryData(queryKey, snapshot);
      setRestored(true);
    } catch (error) {
      setRestoreError((error as Error).message);
    } finally {
      restoring.current = false;
      setRestoringId(undefined);
    }
  };
  return {
    workers:
      query.data?.workers.filter(
        (worker) => worker.repoId === repoId && worker.state === 'archived'
      ) ?? [],
    loading: query.isFetching,
    connected: availability.canSend,
    error: !availability.canSend ? availability.detail : query.error?.message,
    restoringId,
    restoreError,
    restored,
    restore,
    refresh: () => {
      setRestored(false);
      setRestoreError(undefined);
      void query.refetch();
    },
  };
}
