import * as React from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useQueryClient } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import {
  ProjectPlanningResultSchema,
  type Project,
  type ProjectPlanningResult,
} from '@lucidity/shared';
import { getApiUrl } from '@/api/client';
import { getSharedRoomClient } from '@/lib/roomClient';
import { ProjectCaptureQueue, RetryProjectCapture } from '@/lib/project-capture';
import { projectCaptureStorage } from '@/lib/project-capture-storage';
import { useComputerStore } from '@/stores/computerStore';
import { useApiNetworkStore } from '@/stores/apiNetworkStore';
import { invalidateTasks } from '@/hooks/taskCache';
import { withRequestTimeout } from '@/lib/request-timeout';
import { useTaskSync } from '@/lib/local-sync/TaskSyncProvider';
import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import { saveLocalProjectCapture } from '@/lib/local-sync/project-capture';

const Context = React.createContext<ProjectCaptureQueue | null>(null);

export function ProjectCaptureProvider({ children }: { children: React.ReactNode }) {
  const { userId, getToken } = useAuth();
  const queryClient = useQueryClient();
  const {
    database,
    userId: taskUserId,
    accountId: taskAccountId,
    apiUrl: taskApiUrl,
    assertActive: assertTaskActive,
  } = useTaskSync() ?? {};
  const getTokenRef = React.useRef(getToken);
  getTokenRef.current = getToken;
  const [queue, setQueue] = React.useState<ProjectCaptureQueue | null>(null);
  React.useEffect(() => {
    if (!userId) return;
    const base = getApiUrl();
    const request = async (path: string, signal: AbortSignal, body?: unknown) => {
      const token = await getTokenRef.current();
      if (signal.aborted) throw new RetryProjectCapture();
      if (!token) throw new Error('Sign in again to sync this request.');
      return withRequestTimeout(signal, async (requestSignal) => {
        try {
          let response: Response;
          try {
            response = await fetch(`${base}${path}`, {
              method: body === undefined ? 'GET' : 'POST',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: body === undefined ? undefined : JSON.stringify(body),
              signal: requestSignal,
            });
          } catch {
            if (!signal.aborted)
              useApiNetworkStore.setState({ status: 'offline', checkedAt: Date.now() });
            throw new RetryProjectCapture();
          }
          useApiNetworkStore.setState({ status: 'online', checkedAt: Date.now() });
          if (response.status === 408 || response.status === 429 || response.status >= 500)
            throw new RetryProjectCapture();
          if (!response.ok) {
            const data = await response.json().catch(() => null);
            throw new Error(
              typeof data?.error === 'string'
                ? data.error
                : response.status === 404
                  ? 'Project processing needs a server update. Your request is kept here.'
                  : 'Could not save this project. Check your access and try again.'
            );
          }
          return await response.json();
        } catch (error) {
          if (requestSignal.aborted) throw new RetryProjectCapture();
          throw error;
        }
      });
    };
    const current = new ProjectCaptureQueue({
      storage: projectCaptureStorage(JSON.stringify([userId, base])),
      id: uuidv7,
      canSave: () => AppState.currentState === 'active',
      canPlan: () => {
        const client = getSharedRoomClient();
        return (
          !!client?.availability('ask').canSend &&
          client.availability('project-plan').canSend &&
          client.availability('turn-queue').canSend
        );
      },
      context: async (capture, signal) => {
        const all = (await request('/api/organizations', signal)) as {
          id: string;
          name: string;
          handle: string;
          viewerRole?: string;
        }[];
        const organizations = all
          .filter((org) => ['owner', 'admin', 'member'].includes(org.viewerRole ?? ''))
          .map(({ id, name, handle }) => ({ id, name, handle }));
        if (
          capture.organizationId &&
          !organizations.some((org) => org.id === capture.organizationId)
        )
          throw new Error('You can no longer create projects in that organization.');
        return {
          capturedAt: capture.capturedAt,
          timeZone: capture.timeZone,
          organizationId: capture.organizationId,
          organizations,
        };
      },
      plan: (capture, signal) =>
        new Promise<ProjectPlanningResult>((resolve, reject) => {
          const client = getSharedRoomClient();
          if (!client || !capture.context || signal.aborted) {
            reject(new RetryProjectCapture());
            return;
          }
          const abort = () => finish(() => reject(new RetryProjectCapture()));
          const timer = setTimeout(abort, 155_000);
          const finish = (callback: () => void) => {
            clearTimeout(timer);
            signal.removeEventListener('abort', abort);
            callback();
          };
          signal.addEventListener('abort', abort, { once: true });
          client.planProject(capture.planId, capture.text, capture.context, {
            onDelta: () => {},
            onDone: (text) =>
              finish(() => {
                try {
                  resolve(ProjectPlanningResultSchema.parse(JSON.parse(text)));
                } catch {
                  reject(
                    new Error('Could not understand the result. Edit your request or try again.')
                  );
                }
              }),
            onError: () =>
              finish(() =>
                reject(
                  client.availability('ask').canSend
                    ? new Error('Could not prepare your project. Edit the request or try again.')
                    : new RetryProjectCapture()
                )
              ),
            // A pull deliberately reports an interruption while checking its receipt.
            // Keep listening when connected; an actual disconnect returns to the queue.
            onInterrupted: () => {
              if (!client.availability('ask').canSend) abort();
            },
            onGaveUp: () =>
              finish(() => reject(new Error('Processing was interrupted. Retry your request.'))),
            onCancelled: () =>
              finish(() => reject(new Error('Processing stopped. Retry when ready.'))),
          });
        }),
      create: async (capture, signal) => {
        const project = (await request('/api/projects/capture', signal, {
          operationId: capture.id,
          plan: capture.plan,
        })) as Project;
        // Show the confirmed project immediately; background refresh fills in task counts.
        queryClient.setQueryData<Project[]>(['projects'], (current = []) => [
          ...current.filter((entry) => entry.id !== project.id),
          // The capture endpoint only returns projects owned by its caller.
          { ...project, userAccess: 'owner' },
        ]);
        return project;
      },
      createLocal: taskSyncEnabled
        ? (capture, signal) =>
            saveLocalProjectCapture(
              capture,
              signal,
              { accountId: userId, apiUrl: base },
              database && taskUserId && taskAccountId && taskApiUrl && assertTaskActive
                ? {
                    database,
                    userId: taskUserId,
                    accountId: taskAccountId,
                    apiUrl: taskApiUrl,
                    assertActive: assertTaskActive,
                  }
                : undefined
            )
        : undefined,
      onCreated: () => {
        void queryClient.invalidateQueries({ queryKey: ['projects'] });
        void queryClient.invalidateQueries({ queryKey: ['organizations'] });
        void invalidateTasks(queryClient);
      },
    });
    setQueue(current);
    const wake = () => {
      void current.flush();
    };
    const unsubscribeComputer = useComputerStore.subscribe(wake);
    const lifecycle = AppState.addEventListener('change', (state) => {
      if (state === 'active') wake();
    });
    const timer = setInterval(wake, 15_000);
    wake();
    return () => {
      clearInterval(timer);
      unsubscribeComputer();
      lifecycle.remove();
      current.dispose();
    };
  }, [userId, queryClient, database, taskUserId, taskAccountId, taskApiUrl, assertTaskActive]);
  return <Context.Provider value={queue}>{children}</Context.Provider>;
}

const EMPTY = { requests: [], hydrated: false } as const;
const emptySubscribe = () => () => {};
export function useProjectCapture() {
  const queue = React.useContext(Context);
  const snapshot = React.useSyncExternalStore(
    queue?.subscribe ?? emptySubscribe,
    queue?.getSnapshot ?? (() => EMPTY)
  );
  return { queue, ...snapshot };
}
