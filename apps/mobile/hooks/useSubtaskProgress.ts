import * as React from 'react';
import type { Task } from '@lucidity/shared';

export type SubtaskProgress = { completed: number; total: number };

/**
 * Direct-child subtask progress for every task in `tasks`, built once for the whole list.
 *
 * This was a per-row hook that called useTasks() itself, which meant one React Query
 * observer per rendered row, each re-running its select filter over the entire task list
 * whenever anything changed.
 *
 * The counts come from the server (`subtaskTotal` / `subtaskCompleted`), because a scoped
 * list doesn't hold a task's children to count: the Today screen asks for root tasks due
 * this week and never sees their subtasks. Deriving from the list is the fallback, and it
 * is what gives an optimistically created subtask a count before the refetch lands.
 */
export function useSubtaskProgressMap(tasks: Task[]): Map<string, SubtaskProgress> {
  return React.useMemo(() => {
    const map = new Map<string, SubtaskProgress>();
    const fromServer = new Set<string>();

    for (const t of tasks) {
      if (t.subtaskTotal == null) continue;
      map.set(t.id, { total: t.subtaskTotal, completed: t.subtaskCompleted ?? 0 });
      fromServer.add(t.id);
    }

    for (const t of tasks) {
      const parent = t.parentTaskId;
      // Skip a parent the server already counted, or its children would be added twice.
      if (!parent || fromServer.has(parent)) continue;
      const cur = map.get(parent) ?? { completed: 0, total: 0 };
      cur.total += 1;
      if (t.status === 'completed') cur.completed += 1;
      map.set(parent, cur);
    }

    return map;
  }, [tasks]);
}
