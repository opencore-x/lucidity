import * as React from 'react';
import type { Task } from '@lucidity/shared';

export type SubtaskProgress = { completed: number; total: number };

/**
 * Direct-child subtask progress for every task in `tasks`, derived once for the whole list.
 *
 * This was a per-row hook that called useTasks() itself, which meant one React Query
 * observer per rendered row, each re-running its select filter over the entire task list
 * whenever anything changed. A screen already holds the list, so it builds the map once and
 * hands each row its own entry.
 */
export function useSubtaskProgressMap(tasks: Task[]): Map<string, SubtaskProgress> {
  return React.useMemo(() => {
    const map = new Map<string, SubtaskProgress>();
    for (const t of tasks) {
      if (!t.parentTaskId) continue;
      const cur = map.get(t.parentTaskId) ?? { completed: 0, total: 0 };
      cur.total += 1;
      if (t.status === 'completed') cur.completed += 1;
      map.set(t.parentTaskId, cur);
    }
    return map;
  }, [tasks]);
}
