import { useCallback, useRef } from 'react';
import { Alert, Platform } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { tasksApi } from '@/api/tasks';
import { findTask } from '@/hooks/taskCache';
import { pendingTaskDeletions } from '@/lib/pendingTaskDeletions';
import { useSheetStore } from '@/stores/sheetStore';
import type { CardAction } from '@/components/native/deck/cardTokens';

function activeSheetTask(state: ReturnType<typeof useSheetStore.getState>) {
  // iOS keeps the stack through the dismissal animation. Android unmounts on close.
  return state.isPresented || Platform.OS === 'ios' ? state.taskStack[0] : undefined;
}

export function useAttentionCardAction(taskId?: string): CardAction {
  const router = useRouter();
  const queryClient = useQueryClient();
  const openSheet = useSheetStore((s) => s.openSheet);
  const taskInSheet = useSheetStore((s) => !!taskId && activeSheetTask(s)?.id === taskId);
  const opening = useRef(false);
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
      const task = findTask(queryClient, id) ?? (await tasksApi.get(id));
      if (pendingTaskDeletions.has(id)) throw new Error('This task has been deleted.');
      return task;
    },
    retry: false,
    networkMode: 'always',
    onSettled: () => {
      opening.current = false;
    },
  });

  return {
    label: taskId ? 'Open task' : 'View tasks',
    pending: open.isPending || taskInSheet,
    onPress: () => {
      if (!taskId) {
        router.push('/(tabs)/(search)');
        return;
      }
      // A ref also catches two native taps delivered before React renders pending state.
      if (opening.current || activeSheetTask(useSheetStore.getState())) return;
      opening.current = true;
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
