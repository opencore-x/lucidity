import * as React from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GoalsSnapshotSchema,
  GoalDetailSchema,
  GoalTrackingContextSchema,
  type GoalsSnapshot,
  type GoalDetail,
} from '@lucidity/shared';
import { apiClient } from '@/api/client';
import { API_URL } from '@/stores/envStore';

export function useGoals(enabled = true) {
  const { userId } = useAuth();
  const client = useQueryClient();
  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active')
        void client.invalidateQueries({ queryKey: ['goals', API_URL, userId] });
    });
    return () => subscription.remove();
  }, [client, userId]);
  return useQuery({
    queryKey: ['goals', API_URL, userId],
    enabled: !!userId && enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) =>
      GoalsSnapshotSchema.parse(await apiClient('/api/goals', { signal })),
    refetchInterval: 60_000,
  });
}
export function useGoalContext(id?: string) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['goal-context', API_URL, userId, id],
    enabled: !!userId && !!id,
    retry: false,
    queryFn: async ({ signal }) =>
      GoalTrackingContextSchema.parse(await apiClient(`/api/goals/${id}/context`, { signal })),
  });
}
export function useGoalWrite() {
  const { userId } = useAuth();
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: async ({
      path,
      body,
      method = 'POST',
    }: {
      path: string;
      body: unknown;
      method?: string;
    }): Promise<GoalDetail> => {
      if (!userId) throw new Error('Sign in to save your goal.');
      return GoalDetailSchema.parse(
        await apiClient('/api/goals' + path, { method, body: JSON.stringify(body) })
      );
    },
    onSuccess: (detail) => {
      client.setQueryData<GoalsSnapshot>(['goals', API_URL, userId], (old) =>
        old
          ? {
              goals: [detail, ...old.goals.filter((item) => item.goal.id !== detail.goal.id)],
              refreshedAt: new Date().toISOString(),
            }
          : { goals: [detail], refreshedAt: new Date().toISOString() }
      );
      void client.invalidateQueries({ queryKey: ['goals', API_URL, userId] });
      void client.invalidateQueries({
        queryKey: ['goal-context', API_URL, userId, detail.goal.id],
      });
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ['goals', API_URL, userId] });
    },
  });
  return mutation;
}
