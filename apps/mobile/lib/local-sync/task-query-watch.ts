import type { AbstractPowerSyncDatabase } from '@powersync/common';
import type { QueryClient } from '@tanstack/react-query';
import { taskSyncSchema } from './task-schema';

export const taskQueryRoots = new Set([
  'tasks',
  'task',
  'taskSearch',
  'taskCounts',
  'task-trash',
  'task-occurrences',
  'task-sync-recoveries',
  'projects',
  'milestones',
  'milestoneProgress',
]);

/** Keep mounted local queries current after both downloads and local writes. */
export function watchTaskQueries(
  database: AbstractPowerSyncDatabase,
  cache: QueryClient,
  onChange: () => void,
): () => void {
  let active = true;
  const dispose = database.onChange({
    onChange: () => {
      if (!active) return;
      void cache.invalidateQueries({
        predicate: (query) => taskQueryRoots.has(String(query.queryKey[0])),
      });
      onChange();
    },
  }, {
    // In SDK 2.3.1 an omitted table list watches nothing. Include local-only recovery
    // and recurrence tables as well as the SDK queue used by the pending count.
    tables: [...taskSyncSchema.tables.map((table) => table.name), 'ps_crud'],
    throttleMs: 50,
  });
  return () => { active = false; dispose(); };
}
