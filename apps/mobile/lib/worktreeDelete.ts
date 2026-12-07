import type { UnmergedWork, WorkerWorkspace, WorkspaceSnapshot } from '@lucidity/shared';

/** The question asked before an archived worktree that still holds work is deleted. */
export function deleteWorktreePrompt(unmerged: UnmergedWork, baseRef?: string): string {
  if (!unmerged.commits)
    return 'This worktree has uncommitted files that were never saved to a branch. Delete anyway?';
  // A repository with no remote records `HEAD`, and older worktrees record nothing.
  const base =
    baseRef && baseRef !== 'HEAD' ? baseRef.replace(/^origin\//, '') : 'its base branch';
  const commits =
    unmerged.commits === 1
      ? `1 commit that isn't in ${base}`
      : `${unmerged.commits} commits that aren't in ${base}`;
  return unmerged.uncommitted
    ? `This worktree has ${commits}, and uncommitted files. Delete anyway?`
    : `This worktree has ${commits}. Delete anyway?`;
}

/**
 * Delete an archived worktree for good. Nothing is sent before the first yes. The computer answers
 * with any work that would be lost instead of deleting it, and `force` is only sent after a second
 * yes to that. Resolves with the computer's list once the worktree is gone, or with nothing when
 * the person backed out.
 */
export async function confirmWorktreeDelete({
  worker,
  ask,
  send,
}: {
  worker: Pick<WorkerWorkspace, 'workerId' | 'title' | 'baseRef'>;
  ask: (title: string, message: string) => Promise<boolean>;
  send: (force: boolean) => Promise<WorkspaceSnapshot>;
}): Promise<WorkspaceSnapshot | undefined> {
  const kept = (snapshot: WorkspaceSnapshot) =>
    snapshot.workers.some((item) => item.workerId === worker.workerId);
  const first = await ask(
    `Delete ${worker.title}?`,
    'Its conversation, saved files and local branch are removed from your computer. This cannot be undone.'
  );
  if (!first) return undefined;
  let snapshot = await send(false);
  if (kept(snapshot) && snapshot.unmerged) {
    const second = await ask('Unmerged work', deleteWorktreePrompt(snapshot.unmerged, worker.baseRef));
    if (!second) return undefined;
    snapshot = await send(true);
  }
  if (kept(snapshot)) throw new Error('The computer kept this worktree.');
  return snapshot;
}
