import * as React from 'react';
import { Alert } from 'react-native';
import { confirmWorktreeDelete } from '@/lib/worktreeDelete';
import { showWorktreeRestoredToast } from '@/lib/worktreeRestoreToast';
import { useFocusEffect } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';

const ask = (title: string, message: string) =>
  new Promise<boolean>((resolve) => {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Delete', style: 'destructive', onPress: () => resolve(true) },
    ]);
  });

export function useArchivedWorktrees(repoId: string) {
  const availability = useComputerAvailability('workspaces');
  const account = useComputerStore((state) => state.account);
  const computerId = useComputerStore((state) => state.presence?.computer?.id);
  // An older computer rejects the command, so Delete is only offered once it says it can.
  const canDelete = useComputerStore(
    (state) => !!state.presence?.runtime?.features.includes('worktree-delete')
  );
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
  // One restore or delete at a time, including while a delete is still being confirmed.
  const busy = React.useRef(false);
  const [restoringId, setRestoringId] = React.useState<string>();
  const [deletingId, setDeletingId] = React.useState<string>();
  const [actionError, setActionError] = React.useState<string>();
  const restore = async (workerId: string) => {
    if (busy.current) return;
    busy.current = true;
    setRestoringId(workerId);
    setActionError(undefined);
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
      showWorktreeRestoredToast(workerId);
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      busy.current = false;
      setRestoringId(undefined);
    }
  };
  /** Resolves true once the computer has deleted the worktree. */
  const remove = async (workerId: string) => {
    const target = query.data?.workers.find(
      (worker) => worker.workerId === workerId && worker.repoId === repoId
    );
    if (!target || busy.current) return false;
    busy.current = true;
    setActionError(undefined);
    try {
      const snapshot = await confirmWorktreeDelete({
        worker: target,
        ask,
        send: async (force) => {
          // Checked at every send: a question can sit open while the phone changes computer, and
          // another computer answers a delete for a worktree it never had as if it were done.
          const client = getSharedRoomClient();
          const current = useComputerStore.getState();
          if (
            !client?.availability('worktree-delete').canSend ||
            current.account !== account ||
            current.presence?.computer?.id !== computerId
          )
            throw new Error('Reconnect this computer before deleting the worktree.');
          setDeletingId(workerId);
          try {
            await cache.cancelQueries({ queryKey });
            return await client.workspaces({
              action: 'delete',
              repoId,
              workerId,
              ...(force ? { force } : {}),
            });
          } finally {
            setDeletingId(undefined);
          }
        },
      });
      if (!snapshot) return false;
      cache.setQueryData(queryKey, snapshot);
      return true;
    } catch (error) {
      setActionError((error as Error).message);
      return false;
    } finally {
      busy.current = false;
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
    canDelete,
    restoringId,
    deletingId,
    actionError,
    restore,
    remove,
    refresh: () => {
      setActionError(undefined);
      void query.refetch();
    },
  };
}
