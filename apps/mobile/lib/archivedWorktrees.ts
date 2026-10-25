import type { WorkerWorkspace } from '@lucidity/shared';

/** Search every archived title/branch, preserving stable newest-activity-first order. */
export function searchArchivedWorktrees(workers: WorkerWorkspace[], query: string) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return workers
    .filter((worker) => {
      const text = `${worker.title} ${worker.branch ?? ''}`.toLocaleLowerCase();
      return terms.every((term) => text.includes(term));
    })
    .sort((a, b) => {
      const time = (value: string) => Date.parse(value) || 0;
      return time(b.updatedAt) - time(a.updatedAt) || a.workerId.localeCompare(b.workerId);
    });
}
