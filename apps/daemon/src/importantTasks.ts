import { FLAGGED_PRIORITY_MAX } from '@lucidity/runtime';
import type { ApiClient } from '@lucidity/runtime';
import type { Task } from '@lucidity/shared';

/** Don't let a pathological backlog flood the prompt — the board only has room for a few. */
const MAX_FLAGGED = 8;

/**
 * Tasks flagged as important, wherever they sit in the hierarchy (#320).
 *
 * This exists because `/api/tasks/today` filters `isNull(parentTaskId)` — root tasks only. That's
 * right for the Today screen, but it meant a task you *told* Lucid was important never reached the
 * attention board if it happened to be a subtask. Which is exactly what happened the first time:
 * Lucid recorded the priority faithfully, filed it under its parent because that was the correct
 * place for it, and thereby made it invisible to the board it was created to appear on.
 *
 * So importance is fetched on its own terms — by priority, ignoring parentage and ignoring due
 * dates. A thing being important is not the same claim as it being due.
 *
 * Best-effort like every other context read: on failure the briefing still runs, just without the
 * flagged section.
 */
export async function loadFlaggedTasks(api: ApiClient): Promise<Task[]> {
  try {
    const res = await api.request<{ tasks: Task[] }>(
      `/api/tasks?sort_by=priority&limit=200`,
    );
    return (res.tasks ?? [])
      .filter(
        (t) =>
          t.status !== 'completed' &&
          typeof t.priority === 'number' &&
          t.priority <= FLAGGED_PRIORITY_MAX,
      )
      .sort((a, b) => (a.priority ?? 500) - (b.priority ?? 500))
      .slice(0, MAX_FLAGGED);
  } catch {
    return [];
  }
}
