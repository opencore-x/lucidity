// Synthetic native UI fixture. Real card store/flip; no personal account or network requests.
import * as React from 'react';
import { Alert } from 'react-native';
import {
  DEFAULT_CARD_PREFERENCES,
  applyStudioCommand,
  buildHabitHistory,
  shiftStudioDate,
  studioLocalDate,
  type StudioSnapshot,
  type WeeklyReview,
} from '@lucidity/shared';
import { CardStore } from '../../lib/local-sync/card-store';
const today = studioLocalDate(new Date(), 'UTC');
const start = shiftStudioDate(today, -81);
export const habitId = '01900000-0000-7000-8000-000000000001';
const days = Array.from({ length: 82 }, (_, i) => shiftStudioDate(start, i)).filter(
  (_, i) => i % 9 !== 0 && i % 10 !== 0
);
const snapshot: StudioSnapshot = {
  revision: 0,
  today,
  refreshedAt: new Date().toISOString(),
  preferences: structuredClone(DEFAULT_CARD_PREFERENCES),
  focus: { active: null, history: [] },
  habits: [
    {
      id: habitId,
      name: 'Guitar practice',
      goal: 'Make time for a little music.',
      color: 'green',
      icon: 'guitar',
      archived: false,
      createdAt: start + 'T12:00:00Z',
      updatedAt: start + 'T12:00:00Z',
      days,
      history: buildHabitHistory(days, today),
    },
  ],
};
const store = new CardStore({ read: async () => null, write: async () => {} });
store.setActive(true);
void store.hydrate().then(() => store.receive(snapshot));
export const studioTimeZone = () => 'UTC';
export function useCardStudio() {
  const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot);
  return {
    data: state.data,
    store,
    hydrated: state.hydrated,
    syncState: state,
    timeZone: 'UTC',
    isError: false,
    isPending: !state.data,
    isFetching: false,
    retrySync: async () => {},
    refetch: async () => {},
  };
}
export function useStudioMutation() {
  const [pending, setPending] = React.useState(false);
  const mutateAsync = async ({
    path,
    body,
  }: {
    path: string;
    body: Record<string, unknown>;
    method?: string;
  }) => {
    setPending(true);
    try {
      await store.updateConfirmed((data) =>
        path.endsWith('/check-in')
          ? applyStudioCommand(data, {
              type: 'check-in',
              habitId,
              day: String(body.day),
              checked: Boolean(body.checked),
              timeZone: 'UTC',
            })
          : {
              ...data,
              habits: data.habits.map((habit) =>
                habit.id === habitId ? { ...habit, ...body } : habit
              ),
            }
      );
    } finally {
      setPending(false);
    }
  };
  return {
    pending,
    isPending: pending,
    mutateAsync,
    mutate: (input: Parameters<typeof mutateAsync>[0]) => {
      void mutateAsync(input).catch((error) => Alert.alert('Save failed', String(error)));
    },
    preference: async () => {},
    preferences: async () => {},
  };
}
export function useWeeklyReview() {
  return {
    data: undefined as WeeklyReview | undefined,
    isPending: false,
    isError: false,
    refetch: async () => {},
  };
}
