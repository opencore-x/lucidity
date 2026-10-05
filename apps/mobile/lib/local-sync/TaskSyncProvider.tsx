import { refreshLocalRecurrenceClock } from './task-recurrence';
import { pendingTaskCommandsQuery } from './task-queries';
import * as React from 'react';
import { ActivityIndicator, AppState, Button, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import type { AbstractPowerSyncDatabase, SyncStatus } from '@powersync/common';
import { useQueryClient } from '@tanstack/react-query';
import { getApiUrl } from '../../api/client';
import { captureSessionFetch } from '../auth/requestSession';
import { withRequestTimeout } from '../request-timeout';
import { taskSyncEnabled } from './task-config';
import { taskDatabaseScope } from './task-files';
import { taskDatabaseLeases } from './task-lease';
import { readTaskProfile, writeTaskProfile } from './task-profile';
import { registerTaskRuntime, type TaskRuntime } from './task-runtime';
import { createTaskSyncSession } from './task-session';

type State = TaskRuntime & {
  status: SyncStatus;
  pending: number;
  recoveryCount: number;
  error: Error | null;
  retry(): Promise<void>;
};
const Context = React.createContext<State | null>(null);
export const useTaskSync = () => React.useContext(Context);
const taskQueryRoots = new Set([
  'tasks',
  'task',
  'taskSearch',
  'taskCounts',
  'task-trash',
  'task-occurrences',
  'task-sync-recoveries',
  'projects',
  'milestones',
  'milestoneProgress',
]);

export function TaskSyncProvider({
  accountId,
  children,
}: {
  accountId: string | null | undefined;
  children: React.ReactNode;
}) {
  if (!taskSyncEnabled || !accountId) return children;
  return (
    <AccountTaskSync key={accountId} accountId={accountId}>
      {children}
    </AccountTaskSync>
  );
}

function AccountTaskSync({
  accountId,
  children,
}: {
  accountId: string;
  children: React.ReactNode;
}) {
  const cache = useQueryClient();
  const [state, setState] = React.useState<State | null>(null);
  const [failure, setFailure] = React.useState<Error | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    // Routes normally dismisses the splash, but it mounts after this storage gate.
    // Reveal our progress and retry UI even when opening the database fails.
    void SplashScreen.hideAsync().catch(() => {});
    let active = true;
    let session: ReturnType<typeof createTaskSyncSession> | undefined;
    const disposers: (() => void)[] = [];
    const controller = new AbortController();
    const assertActive = () => {
      if (!active) throw new Error('Task account session closed.');
    };
    const apiUrl = getApiUrl();
    const authenticatedFetch = captureSessionFetch();
    const lease = taskDatabaseLeases.acquire(
      taskDatabaseScope(apiUrl, accountId),
      async () => {
        const { openTaskDatabase } = await import('./task-database');
        assertActive();
        return openTaskDatabase(apiUrl, accountId);
      },
    );
    async function start() {
      const database: AbstractPowerSyncDatabase = await lease.ready;
      assertActive();
      await refreshLocalRecurrenceClock(database);
      let profile = await readTaskProfile(database);
      assertActive();
      if (!profile) {
        profile = await withRequestTimeout(
          controller.signal,
          async (signal) => {
            const response = await authenticatedFetch(
              `${apiUrl}/api/users/me`,
              { signal },
            );
            if (!response.ok)
              throw new Error(
                'Connect once to set up saved tasks for this account.',
              );
            const value: unknown = await response.json();
            assertActive();
            if (signal.aborted) throw new Error('Opening saved tasks timed out. Try again.');
            return writeTaskProfile(database, value);
          },
        );
      }
      assertActive();
      for (const root of taskQueryRoots)
        cache.setQueryDefaults([root], { networkMode: 'always', retry: false });
      cache.setQueryData(['me'], profile);
      session = createTaskSyncSession(apiUrl, profile.id);
      const runtime = { database, userId: profile.id, assertActive };
      disposers.push(registerTaskRuntime(runtime));
      const retry = async () => {
        assertActive();
        await database.disconnect();
        assertActive();
        await database.connect(session!.connector);
      };
      const initial: State = {
        ...runtime,
        status: database.currentStatus,
        pending: 0,
        recoveryCount: 0,
        error: null,
        retry,
      };
      setState(initial);
      const refreshCounts = async () => {
        const pendingQuery = pendingTaskCommandsQuery();
        const [queue, recovery] = await Promise.all([
          database.get<{count: number}>(pendingQuery.sql, pendingQuery.parameters),
          database.get<{ total: number }>(
            'SELECT COUNT(*) AS total FROM task_sync_recoveries',
          ),
        ]);
        if (active)
          setState((old) =>
            old
              ? { ...old, pending: queue.count, recoveryCount: recovery.total }
              : old,
          );
      };
      const report = (error: unknown) => {
        if (active)
          setState((old) =>
            old
              ? {
                  ...old,
                  error:
                    error instanceof Error ? error : new Error(String(error)),
                }
              : old,
          );
      };
      let clockWork: Promise<void> | undefined;
      let clockAgain = false;
      const refreshClock = () => {
        clockAgain = true;
        clockWork ??= (async () => {
          do {
            clockAgain = false;
            assertActive();
            await refreshLocalRecurrenceClock(database);
          } while (clockAgain && active);
        })().finally(() => { clockWork = undefined; });
        return clockWork;
      };
      disposers.push(
        database.registerListener({
          statusChanged: (status) => {
            if (active)
              setState((old) => (old ? { ...old, status, error: null } : old));
            void refreshCounts().catch(report);
          },
        }),
      );
      disposers.push(
        database.onChange(
          {
            onChange: () => {
              if (!active) return;
              void cache.invalidateQueries({
                predicate: (query) =>
                  taskQueryRoots.has(String(query.queryKey[0])),
              });
              void refreshCounts().catch(report);
            },
          },
          { throttleMs: 50 },
        ),
      );
      disposers.push(database.onChange({onChange: () => {
        if (active) void refreshClock().catch(report);
      }}, {tables: ['tasks', 'task_occurrences'], throttleMs: 100}));
      disposers.push(
        cache.getQueryCache().subscribe((event) => {
          if (
            active &&
            event.type === 'updated' &&
            event.action.type === 'success' &&
            event.query.queryKey.length === 1 &&
            event.query.queryKey[0] === 'me'
          ) {
            const value = event.query.state.data as { id?: string } | undefined;
            if (value?.id === runtime.userId)
              void writeTaskProfile(database, value).catch(report);
          }
        }),
      );
      const foreground = AppState.addEventListener('change', (next) => {
        if (next === 'active' && active) {
          void refreshClock().catch(report);
          void database.connect(session!.connector).catch(report);
        }
      });
      disposers.push(() => foreground.remove());
      const clock = setInterval(() => {
        if (active && AppState.currentState === 'active') void refreshClock().catch(report);
      }, 60_000);
      disposers.push(() => clearInterval(clock));
      await refreshCounts();
      assertActive();
      void database.connect(session.connector).catch(report);
    }
    void start().catch((error: unknown) => {
      if (active)
        setFailure(error instanceof Error ? error : new Error(String(error)));
    });
    return () => {
      active = false;
      controller.abort();
      session?.close();
      disposers.forEach((dispose) => dispose());
      void lease.release().catch(() => {});
    };
  }, [accountId, attempt, cache]);
  if (failure || !state)
    return (
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          gap: 16,
          padding: 24,
        }}
      >
        {failure ? (
          <>
            <Text accessibilityRole="alert">{failure.message}</Text>
            <Button
              title="Try again"
              onPress={() => {
                setState(null);
                setFailure(null);
                setAttempt((value) => value + 1);
              }}
            />
          </>
        ) : (
          <>
            <ActivityIndicator />
            <Text>Opening saved tasks…</Text>
          </>
        )}
      </View>
    );
  return <Context.Provider value={state}>{children}</Context.Provider>;
}
