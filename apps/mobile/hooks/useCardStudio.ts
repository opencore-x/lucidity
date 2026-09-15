import * as React from 'react';
import { AppState, Alert } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system/legacy';
import {
  CardPreferencesSchema,
  StudioSnapshotSchema,
  WeeklyReviewSchema,
  type CardPreferenceChange,
  type StudioSnapshot,
} from '@lucidity/shared';
import { apiClient } from '@/api/client';
import { API_URL } from '@/stores/envStore';

export const studioTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const cachePath = (key: readonly unknown[]) =>
  FileSystem.documentDirectory + `card-studio-${encodeURIComponent(JSON.stringify(key))}.json`;
let saving = Promise.resolve();
function save(key: readonly unknown[], data: unknown) {
  saving = saving.then(async () => {
    try {
      const path = cachePath(key);
      await FileSystem.writeAsStringAsync(path + '.tmp', JSON.stringify(data));
      await FileSystem.moveAsync({ from: path + '.tmp', to: path });
    } catch {
      /* The live cache remains available if device storage is full. */
    }
  });
}

export function useCardStudio() {
  const { userId, isLoaded } = useAuth();
  const client = useQueryClient();
  const timeZone = studioTimeZone();
  const key = React.useMemo(
    () => ['card-studio', API_URL, userId, timeZone] as const,
    [userId, timeZone]
  );
  const [hydratedKey, setHydratedKey] = React.useState('');
  const identity = JSON.stringify(key);
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stored = StudioSnapshotSchema.safeParse(
          JSON.parse(await FileSystem.readAsStringAsync(cachePath(key)))
        );
        if (!cancelled && stored.success && !client.getQueryData(key))
          client.setQueryData(key, stored.data, { updatedAt: 0 });
      } catch {
        /* A missing or old cache is an ordinary first load. */
      }
      if (!cancelled) setHydratedKey(identity);
    })();
    return () => {
      cancelled = true;
    };
  }, [client, key, identity]);
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      StudioSnapshotSchema.parse(
        await apiClient('/api/card-studio?timeZone=' + encodeURIComponent(timeZone), { signal })
      ),
    enabled: isLoaded && !!userId && hydratedKey === identity,
    staleTime: 30_000,
    retry: false,
    networkMode: 'always',
  });
  React.useEffect(() => {
    if (userId && query.data) save(key, query.data);
  }, [key, query.data, userId]);
  const { refetch } = query;
  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && userId) void refetch();
    });
    return () => subscription.remove();
  }, [refetch, userId]);
  return { ...query, key, userId, timeZone, hydrated: hydratedKey === identity };
}

export function useStudioMutation() {
  const { userId } = useAuth();
  const client = useQueryClient();
  const mutationKey = ['card-studio-write', API_URL, userId];
  const pending = useIsMutating({ mutationKey }) > 0;
  const mutation = useMutation({
    mutationKey,
    scope: { id: JSON.stringify(mutationKey) },
    mutationFn: ({
      path,
      body,
      method = 'POST',
    }: {
      path: string;
      body: unknown;
      method?: string;
    }) => {
      if (!userId) throw new Error('Sign in to save your cards.');
      return apiClient<unknown>('/api/card-studio' + path, { method, body: JSON.stringify(body) });
    },
    retry: false,
    networkMode: 'always',
    onSuccess: (result, variables) => {
      if (variables.path === '/preferences') {
        const preferences = CardPreferencesSchema.parse(result);
        client.setQueriesData<StudioSnapshot>(
          { queryKey: ['card-studio', API_URL, userId] },
          (old) => (old ? { ...old, preferences } : old)
        );
      }
    },
    onError: (error) =>
      Alert.alert(
        'Couldn’t save',
        error.message + '\nYour previous data is still here. Try again when connected.'
      ),
    onSettled: () => client.invalidateQueries({ queryKey: ['card-studio', API_URL, userId] }),
  });
  const preference = (change: CardPreferenceChange) =>
    mutation.mutateAsync({ path: '/preferences', method: 'PATCH', body: change });
  return { ...mutation, pending, preference };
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
  const { refetch } = query;
  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && enabled && userId) void refetch();
    });
    return () => subscription.remove();
  }, [refetch, enabled, userId]);
  return query;
}
