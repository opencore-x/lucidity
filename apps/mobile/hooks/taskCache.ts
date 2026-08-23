import type { QueryClient } from '@tanstack/react-query';
import type { Task } from '@lucidity/shared';

/**
 * The one place that knows how tasks are cached.
 *
 * Ten screens read the task list and around fifteen call sites write to it optimistically,
 * and every one of them used to name the `['tasks']` key by hand. That made the key shape
 * impossible to move: scoping the list per project means several cache entries instead of
 * one, and fifteen hand-written patches would each have to learn about that. They go
 * through here now, so the fan-out has somewhere to live.
 */
export const TASK_LIST_KEY = ['tasks'] as const;

/** Every cached task, or undefined if the list hasn't loaded yet. */
export function readTasks(qc: QueryClient): Task[] | undefined {
  return qc.getQueryData<Task[]>(TASK_LIST_KEY);
}

/** Replace the cached list outright — a rollback to a snapshot taken with {@link readTasks}. */
export function writeTasks(qc: QueryClient, tasks: Task[]): void {
  qc.setQueryData<Task[]>(TASK_LIST_KEY, tasks);
}

/**
 * Apply `fn` to the cached list. A list that hasn't loaded is left alone rather than seeded,
 * so a patch can't invent a short list that a screen would then render as the whole truth.
 */
export function patchTasks(qc: QueryClient, fn: (tasks: Task[]) => Task[]): void {
  qc.setQueryData<Task[]>(TASK_LIST_KEY, (old) => (old ? fn(old) : old));
}

/**
 * Put a task at the top of the cached list, matching the server's default order (position
 * NULLS FIRST, then newest). Seeds the list if it hasn't loaded, because a create has to be
 * visible either way.
 */
export function insertTask(qc: QueryClient, task: Task): void {
  qc.setQueryData<Task[]>(TASK_LIST_KEY, (old) => (old ? [task, ...old] : [task]));
}

/** Stop in-flight task fetches, so a refetch can't land on top of an optimistic write. */
export function cancelTaskFetches(qc: QueryClient): Promise<void> {
  return qc.cancelQueries({ queryKey: TASK_LIST_KEY });
}

/** Mark the task list stale so it refetches. */
export function invalidateTasks(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: TASK_LIST_KEY });
}
