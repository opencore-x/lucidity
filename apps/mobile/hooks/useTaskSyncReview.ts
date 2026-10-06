import { Alert, Share } from 'react-native';
import { useClerk } from '@clerk/clerk-expo';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTaskSync } from '@/lib/local-sync/TaskSyncProvider';
import { withTaskRuntime } from '@/lib/local-sync/task-runtime';
import { taskSyncHelp, taskSyncLabel, taskSyncNeedsSignIn } from '@/lib/local-sync/task-status';
import {
  copyRecoveryToInbox,
  discardRecovery,
  exportRecovery,
  recoveryFromRow,
  recoveryQuery,
  retryRecovery,
  type TaskRecovery,
} from '@/lib/local-sync/task-recovery';

export function recoveryTitle(recovery: TaskRecovery) {
  const action = recovery.command.action;
  if (typeof recovery.snapshot?.title === 'string')
    return recovery.snapshot.title;
  if (typeof recovery.snapshot?.name === 'string')
    return recovery.snapshot.name;
  if ('data' in action && 'title' in action.data && action.data.title)
    return action.data.title;
  if ('data' in action && 'name' in action.data && action.data.name)
    return action.data.name;
  return action.kind === 'reorder' ? 'Task order' : 'Saved task change';
}
export function useTaskSyncReview() {
  const sync = useTaskSync();
  const { signOut } = useClerk();
  const signInAgain = useMutation({mutationFn: () => signOut(), networkMode: 'always', retry: false});
  const query = useQuery({
    queryKey: ['task-sync-recoveries'],
    networkMode: 'always',
    retry: false,
    enabled: !!sync,
    queryFn: () =>
      withTaskRuntime(async ({ database }) => {
        const query = recoveryQuery();
        return (
          await database.getAll<Record<string, unknown>>(
            query.sql,
            query.parameters,
          )
        ).map(recoveryFromRow);
      }),
  });
  const action = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: ({
      kind,
      record,
    }: {
      kind: 'retry' | 'copy' | 'discard' | 'export';
      record: TaskRecovery;
    }) =>
      withTaskRuntime(async ({ database, userId, assertActive }) => {
        if (kind === 'retry') await retryRecovery(database, userId, record.id);
        if (kind === 'copy') {
          await copyRecoveryToInbox(database, userId, record.id);
          assertActive();
          Alert.alert('Copy saved', 'Your recovered task is in Inbox.');
        }
        if (kind === 'discard') await discardRecovery(database, record.id);
        if (kind === 'export')
          await Share.share({
            message: exportRecovery(record),
            title: 'Lucidity saved change',
          });
      }),
    onSettled: () => {
      void query.refetch();
    },
  });
  const retryConnection = useMutation({
    mutationFn: async () => {
      await sync?.retry();
    },
    networkMode: 'always',
    retry: false,
  });
  const discard = (record: TaskRecovery) =>
    Alert.alert(
      'Discard saved change?',
      'This removes the recovery copy from this device. Export it first if you want to keep it.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => action.mutate({ kind: 'discard', record }),
        },
      ],
    );
  return {
    help: sync ? taskSyncHelp(sync) : null,
    needsSignIn: sync ? taskSyncNeedsSignIn(sync) : false,
    signInAgain,
    sync,
    query,
    action,
    discard,
    retryConnection,
    label: sync ? taskSyncLabel(sync) : 'Saved tasks are not enabled yet',
  };
}
