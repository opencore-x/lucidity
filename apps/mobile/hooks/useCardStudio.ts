import * as React from 'react';
import { AppState, Alert } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system/legacy';
import { uuidv7 } from 'uuidv7';
import {
  StudioSnapshotSchema,
  WeeklyReviewSchema,
  StudioCommandSchema,
  StudioAcknowledgmentSchema,
  FocusSessionSchema,
  HabitSchema,
  buildHabitHistory,
  studioLocalDate,
  type CardPreferenceChange,
  type StudioOperation,
} from '@lucidity/shared';
import { apiClient, getApiUrl } from '@/api/client';
import { API_URL } from '@/stores/envStore';
import { CardStore, SyncFailure } from '@/lib/local-sync/card-store';
import { cardStorage } from '@/lib/local-sync/storage';

export const studioTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const cachePath = (key: readonly unknown[]) =>
  FileSystem.documentDirectory + `card-studio-${encodeURIComponent(JSON.stringify(key))}.json`;
let saving = Promise.resolve();
const saved = new Map<string, unknown>();
function save(key: readonly unknown[], data: unknown) {
  const identity = JSON.stringify(key);
  if (saved.get(identity) === data) return;
  saved.set(identity, data);
  saving = saving.then(async () => {
    try {
      const path = cachePath(key);
      await FileSystem.writeAsStringAsync(path + '.tmp', JSON.stringify(data));
      await FileSystem.moveAsync({ from: path + '.tmp', to: path });
    } catch {
      saved.delete(identity); // A replaceable read cache; durable writes use SQLite.
    }
  });
}
const StudioContext = React.createContext<ReturnType<typeof useStudioProvider> | null>(null);
export function CardStudioProvider({ children }: { children: React.ReactNode }) {
  return React.createElement(StudioContext.Provider, { value: useStudioProvider() }, children);
}
function useStudioProvider() {
  const { userId, getToken } = useAuth();
  const client = useQueryClient();
  const [timeZone, setTimeZone] = React.useState(studioTimeZone);
  const key = React.useMemo(
    () => ['card-studio', API_URL, userId, timeZone] as const,
    [userId, timeZone]
  );
  // Provider is keyed by account at the app root. The outbox itself is not tied to
  // a screen or timezone, so changing either cannot strand pending operations.
  const [store] = React.useState(
    () => new CardStore(cardStorage(JSON.stringify([API_URL, userId]), key))
  );
  const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot);
  const active = React.useRef(false);
  const requests = React.useRef(new Set<AbortController>());
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const generation = store.readGeneration;
      const snapshot = StudioSnapshotSchema.parse(
        await apiClient(
          '/api/card-studio?habitContributions=1&goals=1&timeZone=' + encodeURIComponent(timeZone),
          { signal }
        )
      );
      if (active.current && !signal.aborted) await store.receive(snapshot, generation);
      return snapshot;
    },
    enabled: !!userId && state.hydrated,
    staleTime: 60_000,
    retry: false,
    networkMode: 'always',
  });
  const send = React.useCallback(
    async (operation: StudioOperation) => {
      const controller = new AbortController();
      requests.current.add(controller);
      const timer = setTimeout(() => controller.abort(), 12_000);
      try {
        const token = await Promise.race([
          getToken(),
          new Promise<never>((_resolve, reject) =>
            controller.signal.addEventListener('abort', () => reject(new Error('Sync timed out')), {
              once: true,
            })
          ),
        ]);
        if (!active.current || controller.signal.aborted) throw new Error('Sync paused');
        if (!token) throw new SyncFailure('Sign in again to sync your cards.', 401);
        // Capture this provider's token, never another account's global token getter.
        const response = await fetch(getApiUrl() + '/api/card-studio/sync?habitContributions=1&goals=1', {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(operation),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok)
          throw new SyncFailure(
            typeof body?.error === 'string' ? body.error : 'This change could not sync. Try again.',
            response.status
          );
        return StudioAcknowledgmentSchema.parse(body);
      } finally {
        clearTimeout(timer);
        requests.current.delete(controller);
      }
    },
    [getToken]
  );
  const sync = React.useCallback(() => store.flush(send).catch(() => {}), [store, send]);
  React.useEffect(() => {
    const controllers = requests.current;
    active.current = true;
    store.setActive(true);
    void store.hydrate();
    return () => {
      active.current = false;
      store.setActive(false);
      controllers.forEach((controller) => controller.abort());
    };
  }, [store]);
  React.useEffect(() => {
    if (!state.hydrated || !state.pending || state.authRequired) return;
    // The first local commit sends immediately; offline retries back off up to a minute.
    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;
    let delay = 2000;
    const run = async () => {
      await sync();
      if (cancelled || !store.getSnapshot().pending || store.getSnapshot().authRequired) return;
      timer = setTimeout(run, delay + Math.random() * 500);
      delay = Math.min(delay * 2, 60_000);
    };
    void run();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [state.hydrated, state.pending, state.authRequired, store, sync]);
  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (value) => {
      store.setActive(value === 'active');
      if (value !== 'active') return;
      setTimeZone(studioTimeZone());
      void store.hydrate().then(sync);
      void client.invalidateQueries({ queryKey: ['card-studio', API_URL, userId] });
      void client.invalidateQueries({ queryKey: ['card-studio-weekly', API_URL, userId] });
    });
    return () => subscription.remove();
  }, [store, sync, client, userId]);
  const retrySync = async () => {
    await store.hydrate();
    await store.retryFailures();
    await sync();
  };
  const refetchQuery = query.refetch;
  const refetch = React.useCallback(async () => {
    await store.hydrate();
    return refetchQuery();
  }, [store, refetchQuery]);
  return {
    ...query,
    data: state.data,
    key,
    userId,
    timeZone,
    hydrated: state.hydrated,
    isPending: !state.data && !query.isError,
    store,
    syncState: state,
    retrySync,
    sync,
    refetch,
  };
}
export function useCardStudio() {
  const studio = React.useContext(StudioContext);
  if (!studio) throw new Error('Card Studio requires its account provider');
  return studio;
}

export function useStudioMutation() {
  const { userId, store, refetch, sync, timeZone } = useCardStudio();
  const mutation = useMutation({
    mutationKey: ['card-studio-write', API_URL, userId],
    mutationFn: async ({
      path,
      body,
      method = 'POST',
    }: {
      path: string;
      body: unknown;
      method?: string;
    }) => {
      if (!userId) throw new Error('Sign in to save your cards.');
      const check = /^\/habits\/([^/]+)\/check-in$/.exec(path);
      if (check && method === 'PUT') {
        const command = StudioCommandSchema.parse({
          ...(body as object),
          type: 'check-in',
          habitId: check[1],
        });
        await store.enqueue({ version: 1, id: uuidv7(), command });
        void sync();
        return;
      }
      const result = await apiClient<unknown>('/api/card-studio' + path, {
        method,
        body: JSON.stringify(body),
      });
      if (path.startsWith('/focus')) {
        const session = FocusSessionSchema.parse(result);
        await store.updateConfirmed((data) => ({
          ...data,
          focus: {
            active: ['running', 'paused'].includes(session.status) ? session : null,
            history: ['completed', 'ended'].includes(session.status)
              ? [session, ...data.focus.history.filter((item) => item.id !== session.id)].slice(
                  0,
                  30
                )
              : data.focus.history,
          },
        }));
      } else if (path.startsWith('/habits')) {
        const habit = HabitSchema.parse({ ...(result as object), days: [] });
        await store.updateConfirmed((data) => ({
          ...data,
          habits: data.habits.some((item) => item.id === habit.id)
            ? data.habits.map((item) =>
                item.id === habit.id ? { ...habit, days: item.days, history: item.history } : item
              )
            : [
                ...data.habits,
                { ...habit, history: buildHabitHistory([], studioLocalDate(new Date(), timeZone)) },
              ],
        }));
      }
      // These server-confirmed operations (habit creation and focus sessions) have
      // separate offline contracts. Their refresh never holds other controls busy.
      void refetch();
      return result;
    },
    retry: false,
    networkMode: 'always',
    onError: (error) => Alert.alert('Couldn’t save', error.message),
  });
  const preferences = async (changes: CardPreferenceChange[]) => {
    try {
      await store.enqueue({ version: 1, id: uuidv7(), command: { type: 'preferences', changes } });
      void sync();
    } catch (error) {
      Alert.alert('Couldn’t save', error instanceof Error ? error.message : 'Try again.');
      throw error;
    }
  };
  return {
    ...mutation,
    pending: mutation.isPending,
    preference: (change: CardPreferenceChange) => preferences([change]),
    preferences,
  };
}

export function useWeeklyReview(week = 0, offset = 0, enabled = true) {
  const { userId, isLoaded } = useAuth();
  const timeZone = studioTimeZone();
  const client = useQueryClient();
  const key = React.useMemo(
    () => ['card-studio-weekly', API_URL, userId, timeZone, week, offset] as const,
    [userId, timeZone, week, offset]
  );
  const identity = JSON.stringify(key);
  const [hydrated, setHydrated] = React.useState('');
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stored = WeeklyReviewSchema.safeParse(
          JSON.parse(await FileSystem.readAsStringAsync(cachePath(key)))
        );
        if (!cancelled && stored.success && !client.getQueryData(key))
          client.setQueryData(key, stored.data, { updatedAt: 0 });
      } catch {
        /* A missing cache is an ordinary first load. */
      }
      if (!cancelled) setHydrated(identity);
    })();
    return () => {
      cancelled = true;
    };
  }, [client, key, identity]);
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      WeeklyReviewSchema.parse(
        await apiClient(
          `/api/card-studio/weekly?timeZone=${encodeURIComponent(timeZone)}&week=${week}&offset=${offset}`,
          { signal }
        )
      ),
    enabled: enabled && isLoaded && !!userId && hydrated === identity,
    staleTime: 60_000,
    retry: false,
    networkMode: 'always',
  });
  React.useEffect(() => {
    if (userId && query.data && offset === 0) save(key, query.data);
  }, [key, query.data, userId, offset]);
  return query;
}
