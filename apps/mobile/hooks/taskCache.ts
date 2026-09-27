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

/**
 * A filter with every field spelled out, so it can serve as both the cache key and the
 * predicate. The key has to carry the whole filter, not just the project: a write needs to
 * decide whether a task belongs in the "root tasks due this week" list as well as in the
 * "everything in this project" one.
 */
type Scope = {
  projectId: string | null | '*';
  milestoneId: string | null;
  rootOnly: boolean;
  open: boolean;
  dueBefore: string | null;
  recent: boolean;
  limit: number | null;
};

function scopeOf(filter: TaskFilter): Scope {
  return {
    projectId: filter.projectId === undefined ? '*' : filter.projectId,
    milestoneId: filter.milestoneId ?? null,
    rootOnly: filter.rootOnly ?? false,
    open: filter.open ?? false,
    dueBefore: filter.dueBefore ? filter.dueBefore.toISOString() : null,
    recent: filter.recent ?? false,
    limit: filter.limit ?? null,
  };
}

/** The cache key one scope's list lives under. */
export function taskListKey(filter: TaskFilter): QueryKey {
  return [ROOT, scopeOf(filter)];
}

/**
 * The cache key for one task fetched on its own. It sits under the same root so a write's
 * invalidate refetches it too, and it holds a task rather than an array, so the patches and
 * snapshots below pass it by.
 */
export function taskKey(id: string): QueryKey {
  return [ROOT, 'one', id];
}

/** Every cached list that has actually loaded, with its key. */
function loadedLists(qc: QueryClient): [QueryKey, Task[]][] {
  return qc
    .getQueriesData<Task[]>({ queryKey: ALL_LISTS })
    .filter((entry): entry is [QueryKey, Task[]] => Array.isArray(entry[1]));
}

/** Identifies one cached list, so a caller holding a snapshot can find that list's copy. */
function scopeId(key: QueryKey): string {
  return JSON.stringify(key[1]);
}

/**
 * Does a list scoped to `key` hold `task`? This mirrors the server's WHERE clause, and it
 * only decides where an OPTIMISTIC row goes: get it wrong and the row sits in the wrong
 * list until the invalidate on settle refetches, not forever.
 *
 * `limit` is deliberately ignored. A top-N list gaining an N+1th row is corrected by the
 * same refetch, and dropping the row instead would hide a task the user just created.
 */
function inScope(key: QueryKey, task: Task): boolean {
  const scope = key[1] as Scope;
  if (scope.projectId !== '*' && scope.projectId !== task.projectId) return false;
  if (scope.milestoneId && scope.milestoneId !== task.milestoneId) return false;
  if (scope.rootOnly && task.parentTaskId) return false;
  if (scope.open && task.status === 'completed') return false;
  if (scope.dueBefore) {
    if (!task.dueDate) return false;
    if (new Date(task.dueDate).getTime() > new Date(scope.dueBefore).getTime()) return false;
  }
  return true;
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

/**
 * Has `id` been completed or deleted, as far as anything cached knows? A completed copy in any
 * list counts, since that's where a toggle lands first. The task's own entry counts too, and it
 * is the only record left once an open-only list refetches and the completed task drops out.
 */
export function isTaskFinished(qc: QueryClient, id: string): boolean {
  const own = qc.getQueryData<Task | null>(taskKey(id));
  return own === null || own?.status === 'completed' || findTask(qc, id)?.status === 'completed';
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

/**
 * Mark every scope's list stale so it refetches, along with the server-side aggregates
 * derived from the same rows. Those are computed by the database now, so a write that
 * changes a count has no other way to reach them.
 */
export function invalidateTasks(qc: QueryClient): Promise<void> {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ALL_LISTS }),
    qc.invalidateQueries({ queryKey: ['taskCounts'] }),
    qc.invalidateQueries({ queryKey: ['taskSearch'] }),
    qc.invalidateQueries({ queryKey: ['card-studio-weekly'] }),
    qc.invalidateQueries({ queryKey: ['task-activity'] }),
    qc.invalidateQueries({ queryKey: ['task-occurrences'] }),
    qc.invalidateQueries({ queryKey: ['day-plans'] }),
    qc.invalidateQueries({ queryKey: ['plan-task-search'] }),
  ]).then(() => undefined);
}
