import type { QueryObserverResult } from '@tanstack/react-query';
import type { Project, Task, UpdateTask } from '@lucidity/shared';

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

/** Unknown project access must remain read-only while the projects load. */
export function canEditSheetTask(task: Task, project: Project | undefined): boolean {
  return !task.projectId || project?.userAccess === 'owner' || project?.userAccess === 'edit';
}

/** Only parents in the same scope; exclude self and every descendant to prevent cycles. */
export function taskParentCandidates(tasks: Task[], task: Task): Task[] {
  const excluded = new Set([task.id]);
  const queue = [task.id];
  while (queue.length) {
    const parent = queue.pop();
    for (const row of tasks) {
      if (row.parentTaskId === parent && !excluded.has(row.id)) {
        excluded.add(row.id);
        queue.push(row.id);
      }
    }
  }
  return tasks.filter(
    (row) => row.projectId === task.projectId && !excluded.has(row.id) && row.status !== 'completed'
  );
}

/** Project-bound references cannot follow a task into an unrelated project. */
export function taskProjectMove(projectId: string | null): UpdateTask {
  return { projectId, milestoneId: null, parentTaskId: null, assigneeId: null };
}

/** Compose's date picker reports UTC calendar dates; task dates are local calendar dates. */
export function localDateFromPicker(picked: Date, previous?: Date | string | null): Date {
  const result = previous ? new Date(previous) : new Date();
  result.setFullYear(picked.getUTCFullYear(), picked.getUTCMonth(), picked.getUTCDate());
  if (!previous) result.setHours(0, 0, 0, 0);
  return result;
}

/** Send local calendar components to the date-only picker without timezone day shifts. */
export function dateForPicker(value: Date | string): string {
  const date = new Date(value);
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())).toISOString();
}
