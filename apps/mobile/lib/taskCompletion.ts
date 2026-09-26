import type { Task } from '@lucidity/shared';

export type TaskCompletion = {
  id: string;
  state: 'pending' | 'completed';
  occurrenceId?: string;
  occurrenceDate?: string;
  needsRefresh?: boolean;
};

/** Capture the selected occurrence before optimistic updates or network requests. */
export function taskCompletion(task: Task | undefined, id: string): TaskCompletion {
  return {
    id,
    state: task?.recurringFrequency || task?.status !== 'completed' ? 'completed' : 'pending',
    ...(task?.recurringFrequency ? {
      occurrenceId: task.currentOccurrenceId ?? undefined,
      occurrenceDate: task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 10) : undefined,
      needsRefresh: !task.currentOccurrenceId,
    } : {}),
    ...(!task ? { needsRefresh: true } : {}),
  };
}
