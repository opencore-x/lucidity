import { Alert } from 'react-native';
import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { milestonesApi } from '@/api/milestones';
import {
  cancelTaskFetches,
  invalidateTasks,
  patchTasks,
  restoreTasks,
  snapshotTasks,
} from '@/hooks/taskCache';
import type { CreateMilestone, Milestone, UpdateMilestone } from '@lucidity/shared';

export function useCreateMilestone() {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: taskSyncEnabled ? 'always' : 'online',
    mutationFn: (data: CreateMilestone) => milestonesApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['milestones'] });
    },
  });
}

export function useMilestones(projectId: string | null) {
  return useQuery({
    queryKey: ['milestones', projectId],
    queryFn: () => milestonesApi.list(projectId!),
    enabled: !!projectId,
  });
}

export function useAllMilestones() {
  return useQuery({
    queryKey: ['milestones'],
    queryFn: () => milestonesApi.list(),
  });
}

export function useUpdateMilestone() {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: taskSyncEnabled ? 'always' : 'online',
    mutationFn: ({ id, data }: { id: string; data: UpdateMilestone }) =>
      milestonesApi.update(id, data),
    onMutate: async ({ id, data }) => {
      if (taskSyncEnabled) return;
      await queryClient.cancelQueries({ queryKey: ['milestones'] });
      const previousMilestones = queryClient.getQueryData<Milestone[]>(['milestones']);

      // The detail screen reads the milestone out of the ['milestones'] list query,
      // so patch it there for an immediate reflection (e.g. description edits).
      queryClient.setQueryData<Milestone[]>(['milestones'], (old) =>
        old?.map((m) => (m.id === id ? { ...m, ...data, updatedAt: new Date() } : m))
      );

      return { previousMilestones };
    },
    onError: (_err, _vars, context) => {
      if (taskSyncEnabled) Alert.alert('Couldn’t save milestone', 'Milestone settings need a connection. Please try again when connected.');
      if (context?.previousMilestones) {
        queryClient.setQueryData(['milestones'], context.previousMilestones);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['milestones'] });
    },
  });
}

export function useMilestoneProgress(milestoneId: string) {
  return useQuery({
    queryKey: ['milestoneProgress', milestoneId],
    queryFn: () => milestonesApi.progress(milestoneId),
  });
}

export function useDeleteMilestone() {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: taskSyncEnabled ? 'always' : 'online',
    mutationFn: (id: string) => milestonesApi.delete(id),
    onMutate: async (id) => {
      if (taskSyncEnabled) return;
      await queryClient.cancelQueries({ queryKey: ['milestones'] });
      await cancelTaskFetches(queryClient);

      const previousMilestones = queryClient.getQueryData<Milestone[]>(['milestones']);
      const previousTasks = snapshotTasks(queryClient);

      queryClient.setQueryData<Milestone[]>(['milestones'], (old) =>
        old?.filter((m) => m.id !== id)
      );

      patchTasks(queryClient, (tasks) =>
        tasks.map((t) => (t.milestoneId === id ? { ...t, milestoneId: null } : t))
      );

      return { previousMilestones, previousTasks };
    },
    onError: (_err, _id, context) => {
      if (taskSyncEnabled) Alert.alert('Couldn’t delete', 'Deleting this item needs a connection. Please try again when connected.');
      if (context?.previousMilestones) {
        queryClient.setQueryData(['milestones'], context.previousMilestones);
      }
      if (context?.previousTasks) {
        restoreTasks(queryClient, context.previousTasks);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['milestones'] });
      void invalidateTasks(queryClient);
      queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] });
    },
  });
}
