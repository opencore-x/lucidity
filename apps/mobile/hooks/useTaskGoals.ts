import * as React from 'react';
import { Alert } from 'react-native';
import { useGoals, useGoalWrite } from './useGoals';
import { taskGoalLinkWrite, taskGoalOptions } from '@/lib/taskGoals';

export function useTaskGoals(taskId: string | undefined, readOnly: boolean) {
  const query = useGoals(!!taskId);
  const write = useGoalWrite();
  const inFlight = React.useRef(false);
  const options = taskGoalOptions(query.data?.goals ?? [], taskId ?? '');
  const selected = options.filter((option) => option.selected);
  const unavailable = !query.data;
  const toggle = async (goalId: string) => {
    if (!taskId || readOnly || inFlight.current) return;
    if (goalId === '__retry__') {
      await query.refetch();
      return;
    }
    const detail = query.data?.goals.find((item) => item.goal.id === goalId);
    if (!detail) return;
    inFlight.current = true;
    try {
      await write.mutateAsync(taskGoalLinkWrite(detail, taskId));
    } catch (error) {
      Alert.alert(
        'Could not update goal link',
        error instanceof Error ? error.message : 'Try again.',
      );
    } finally {
      inFlight.current = false;
    }
  };
  return {
    options: unavailable && query.isError ? [{ value: '__retry__', label: 'Try again' }] : options,
    selection: selected.map((option) => option.value),
    value: unavailable
      ? query.isError
        ? 'Could not load goals'
        : 'Loading…'
      : write.isPending
        ? 'Saving…'
        : selected.length > 1
          ? `${selected.length} goals`
          : (selected[0]?.label ?? (options.length ? 'None' : 'No goals yet')),
    disabled:
      readOnly ||
      write.isPending ||
      (unavailable && !query.isError) ||
      (!unavailable && !options.length),
    toggle: (id: string) => void toggle(id),
  };
}
