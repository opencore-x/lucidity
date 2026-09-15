import type { QueryObserverResult } from '@tanstack/react-query';

type TaskListState = Pick<
  QueryObserverResult<readonly { id: string }[]>,
  'data' | 'status' | 'fetchStatus'
>;

/** A cold, refreshing, paused, or failed list cannot establish that a task was deleted. */
export function taskListConfirmsRemoval(taskId: string | undefined, list: TaskListState): boolean {
  return (
    !!taskId &&
    list.status === 'success' &&
    list.fetchStatus === 'idle' &&
    list.data !== undefined &&
    !list.data.some((task) => task.id === taskId)
  );
}
