import * as React from 'react';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@clerk/clerk-expo';
import { useQuery } from '@tanstack/react-query';
import { tasksApi } from '@/api/tasks';
import { projectsApi } from '@/api/projects';
import { useLucid } from '@/hooks/useLucidAsk';
import { useWorktreesState } from '@/hooks/useWorktreesContext';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { useTranscriptSheetStore } from '@/stores/transcriptSheetStore';
import { API_URL } from '@/stores/envStore';
import { canEditSheetTask } from '@/lib/taskSheet';
import { startTaskHandoff, type TaskHandoffTarget } from '@/lib/taskHandoff';
import { TaskHandoffView } from './TaskHandoffView';

async function loadTask(id: string) {
  const task = await tasksApi.get(id);
  const project = task.projectId ? await projectsApi.get(task.projectId) : undefined;
  return { task, project };
}

export function TaskHandoffScreen({ taskId }: { taskId: string }) {
  const { userId } = useAuth();
  const router = useRouter();
  const lucid = useLucid();
  const { refreshRepos } = lucid;
  const worktrees = useWorktreesState();
  const chat = useComputerAvailability('ask', lucid.providerOf(''));
  const code = useComputerAvailability('code');
  const workspaces = useComputerAvailability('workspaces');
  const queue = useComputerAvailability('turn-queue');
  const [repoId, setRepoId] = React.useState('');
  const [working, setWorking] = React.useState<TaskHandoffTarget['kind'] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const inFlight = React.useRef(false);
  const focused = React.useRef(false);
  const task = useQuery({
    queryKey: ['task-handoff', API_URL, userId, taskId],
    queryFn: () => loadTask(taskId),
    enabled: !!userId && !!taskId,
    retry: false,
  });
  useFocusEffect(
    React.useCallback(() => {
      focused.current = true;
      refreshRepos();
      return () => {
        focused.current = false;
      };
    }, [refreshRepos]),
  );

  const start = async (target: TaskHandoffTarget) => {
    if (inFlight.current || !userId) return;
    inFlight.current = true;
    setWorking(target.kind);
    setError(null);
    const computerId = useComputerStore.getState().presence?.computer?.id;
    try {
      const result = await startTaskHandoff(taskId, target, {
        load: loadTask,
        assertCurrent: () => {
          const computer = useComputerStore.getState();
          if (
            !focused.current ||
            computer.account !== userId ||
            computer.presence?.computer?.id !== computerId
          )
            throw new Error('The account or computer changed. Open the task and try again.');
        },
        ask: lucid.ask,
        createWorker: worktrees.createWorker,
        sendToWorker: worktrees.sendToWorker,
        saveWorkerDraft: (workerId, text) =>
          useComputerDraftStore.getState().put(`worker:${workerId}`, { text }),
      });
      if (!result) {
        setError('Lucid could not start. Check the computer connection and try again.');
        return;
      }
      if (result.kind === 'lucid') {
        if (router.canGoBack()) router.back();
        useTranscriptSheetStore.getState().show();
      } else router.dismissTo({
        pathname: '/(tabs)/(code)',
        params: { worker: result.workerId },
      });
    } catch (failure) {
      if (focused.current)
        setError(failure instanceof Error ? failure.message : 'Could not start this task.');
    } finally {
      inFlight.current = false;
      setWorking(null);
    }
  };
  const workerIssue = [code, workspaces, queue].find(
    (availability) => !availability.canSend,
  )?.detail;
  const readOnly = task.data && !canEditSheetTask(task.data.task, task.data.project);
  return (
    <>
      <Stack.Screen options={{ title: 'Work on task' }} />
      <TaskHandoffView
        title={task.data?.task.title}
        loading={task.isPending}
        error={error ?? (task.isError ? 'Could not load this task. Try again.' : null)}
        readOnly={!!readOnly}
        ready={!!task.data && !task.isError && !readOnly}
        working={working}
        workerReady={worktrees.hydrated}
        chatIssue={chat.canSend ? undefined : chat.detail}
        workerIssue={workerIssue}
        repos={lucid.repos}
        repoId={repoId}
        onSelectRepo={setRepoId}
        onRetry={() => {
          setError(null);
          void task.refetch();
          lucid.refreshRepos();
        }}
        onConnect={() => router.push('/connect-computer')}
        onStart={(target) => void start(target)}
      />
    </>
  );
}
