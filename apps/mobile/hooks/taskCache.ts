import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { Task } from '@lucidity/shared';
import type { TaskFilter } from '@/api/tasks';

/**
 * The one place that knows how tasks are cached.
 *
 * A list is cached per scope: one entry per project, one for the Inbox, and one unscoped
 * entry for the screens that genuinely span projects (Search, Today, notifications). That
 * only works because writes fan out across every entry rather than patching a single key,
 * which is why the ten screens and fifteen optimistic writes all come through here instead
 * of naming a key themselves.
 */
const ROOT = 'tasks';

/** Matches every cached task list, whatever its scope. */
const ALL_LISTS: QueryKey = [ROOT];

/** The scope segment of a key. An unfiltered list is 'all'; the Inbox is 'none'. */
function scopeOf(filter?: TaskFilter): string {
  if (!filter || filter.projectId === undefined) return 'all';
  return filter.projectId ?? 'none';
}

/** The cache key one scope's list lives under. */
export function taskListKey(filter?: TaskFilter): QueryKey {
  return [ROOT, scopeOf(filter)];
}

/** Every cached list that has actually loaded, with its key. */
function loadedLists(qc: QueryClient): [QueryKey, Task[]][] {
  return qc
    .getQueriesData<Task[]>({ queryKey: ALL_LISTS })
    .filter((entry): entry is [QueryKey, Task[]] => Array.isArray(entry[1]));
}

/** Identifies one cached list, so a caller holding a snapshot can find that list's copy. */
function scopeId(key: QueryKey): string {
  return String(key[1]);
}

/** Does a list scoped to `key` hold `task`? */
function inScope(key: QueryKey, task: Task): boolean {
  const scope = scopeId(key);
  return scope === 'all' || scope === (task.projectId ?? 'none');
}

export type TaskSnapshot = Map<string, { key: QueryKey; tasks: Task[] }>;

/** Every cached list as it stands, for rollback. */
export function snapshotTasks(qc: QueryClient): TaskSnapshot {
  return new Map(loadedLists(qc).map(([key, tasks]) => [scopeId(key), { key, tasks }]));
}

/** Put every list back the way {@link snapshotTasks} found it. */
export function restoreTasks(qc: QueryClient, snapshot: TaskSnapshot): void {
  for (const { key, tasks } of snapshot.values()) qc.setQueryData<Task[]>(key, tasks);
}

/** One task, from whichever cached list happens to hold it. */
export function findTask(qc: QueryClient, id: string): Task | undefined {
  for (const [, tasks] of loadedLists(qc)) {
    const hit = tasks.find((t) => t.id === id);
    if (hit) return hit;
  }
  return undefined;
}

/** Every cached task matching `predicate`, deduped — a task is in the unscoped list and its
 *  project's list at once, and a caller counting rows must not see it twice. */
export function selectTasks(qc: QueryClient, predicate: (task: Task) => boolean): Task[] {
  const seen = new Set<string>();
  const out: Task[] = [];
  for (const [, tasks] of loadedLists(qc)) {
    for (const t of tasks) {
      if (!seen.has(t.id) && predicate(t)) {
        seen.add(t.id);
        out.push(t);
      }
    }
  }
  return out;
}

/**
 * Apply `fn` to every cached list. `scope` names the list, so a caller holding a snapshot can
 * look up that list's own previous contents rather than splicing one project's rows into
 * another's. A list that hasn't loaded is left alone rather than seeded, so a patch can't
 * invent a short list a screen would then render as the whole truth.
 */
export function patchTasks(
  qc: QueryClient,
  fn: (tasks: Task[], scope: string) => Task[],
): void {
  for (const [key, tasks] of loadedLists(qc)) {
    qc.setQueryData<Task[]>(key, fn(tasks, scopeId(key)));
  }
}

/**
 * Put `task` at the top of every loaded list it belongs in, matching the server's default
 * order (position NULLS FIRST, then newest). A scope with nothing loaded is skipped: there's
 * no screen reading it, and the invalidate on settle fills it in properly.
 */
export function insertTask(qc: QueryClient, task: Task): void {
  for (const [key, tasks] of loadedLists(qc)) {
    if (inScope(key, task)) qc.setQueryData<Task[]>(key, [task, ...tasks]);
  }
}

/** Stop in-flight task fetches, so a refetch can't land on top of an optimistic write. */
export function cancelTaskFetches(qc: QueryClient): Promise<void> {
  return qc.cancelQueries({ queryKey: ALL_LISTS });
}

/** Mark every scope's list stale so it refetches. */
export function invalidateTasks(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: ALL_LISTS });
}
