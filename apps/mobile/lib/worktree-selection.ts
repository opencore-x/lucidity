import type { WorkerLane } from '../hooks/useWorktrees';

export const selectionKey = (computerId: string | undefined, repoId: string) =>
  JSON.stringify([computerId ?? '', repoId]);

/** Missing, archived or other-computer selections open Main. */
export function selectedWorktree(
  selections: Record<string, string | null> | undefined,
  workers: Record<string, WorkerLane>,
  computerId: string | undefined,
  repoId: string,
): string | null {
  const id = selections?.[selectionKey(computerId, repoId)];
  const lane = id ? workers[id] : undefined;
  return lane &&
    lane.repoId === repoId &&
    !lane.archived &&
    (!lane.computerId || lane.computerId === computerId)
    ? lane.workerId
    : null;
}
