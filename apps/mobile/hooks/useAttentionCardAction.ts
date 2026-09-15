import { useCallback, useRef } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { tasksApi } from '@/api/tasks';
import { findTask } from '@/hooks/taskCache';
import { pendingTaskDeletions } from '@/lib/pendingTaskDeletions';
import { useSheetStore } from '@/stores/sheetStore';
import type { CardAction } from '@/components/native/deck/cardTokens';

export function useAttentionCardAction(taskId?: string): CardAction {
  const router = useRouter();
  const queryClient = useQueryClient();
  const openSheet = useSheetStore((s) => s.openSheet);
  // Do not open a sheet over a different screen if the user navigates during the fetch.
  const focusGeneration = useRef(0);
  useFocusEffect(
    useCallback(
      () => () => {
        focusGeneration.current += 1;
      },
      []
    )
  );
  const open = useMutation({
    mutationFn: async (id: string) => {
      if (pendingTaskDeletions.has(id)) throw new Error('This task has been deleted.');
      return findTask(queryClient, id) ?? tasksApi.get(id);
    },
    retry: false,
    networkMode: 'always',
  });

  return {
    label: taskId ? 'Open task' : 'View tasks',
    pending: open.isPending,
    onPress: () => {
      if (!taskId) {
        router.push('/(tabs)/(search)');
        return;
      }
      if (open.isPending) return;
      const generation = focusGeneration.current;
      open.mutate(taskId, {
        onSuccess: (task) => {
          if (generation === focusGeneration.current) openSheet(task);
        },
        onError: (error) => {
          if (generation !== focusGeneration.current) return;
          Alert.alert('Couldn’t open task', error.message, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'View tasks', onPress: () => router.push('/(tabs)/(search)') },
          ]);
        },
      });
    },
  };
}
