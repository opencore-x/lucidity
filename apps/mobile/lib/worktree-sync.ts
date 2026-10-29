import type { WorkspaceSnapshot, WorktreeOperation } from '@lucidity/shared';
import type { WorkerLane } from '../hooks/useWorktrees';
import { workspaceLane } from './worktree-setup';

export type WorktreeNotice = Pick<WorktreeOperation, 'workerId' | 'title' | 'message' | 'action' | 'state'>;

/** Full, computer-scoped lists are authoritative; history and older daemon replies only merge. */
export function reconcileWorktrees(
  current: Record<string, WorkerLane>, snapshot: WorkspaceSnapshot, computerId: string,
): { workers: Record<string, WorkerLane>; notices: WorktreeNotice[] } {
  const workers = { ...current };
  const notices: WorktreeNotice[] = [];
  const operations = new Map<string, WorktreeOperation>();
  for (const operation of snapshot.operations ?? []) operations.set(operation.workerId, operation);
  const belongs = (lane: WorkerLane) => !lane.computerId || lane.computerId === computerId;
  for (const worker of snapshot.workers) {
    const old = workers[worker.workerId];
    if (old && !belongs(old)) continue;
    const operation = operations.get(worker.workerId);
    const next = { ...workspaceLane(worker, old), computerId, lifecycle: snapshot.operations ? operation : old?.lifecycle };
    if (operation && (operation.id !== old?.lifecycle?.id || operation.state !== old?.lifecycle?.state)) {
      // Receipts remain after Restore. Do not announce an old archive on a ready worktree.
      const relevant = operation.state !== 'done' || worker.state === 'archived';
      if (relevant && old) notices.push(operation);
      if (relevant) {
        const id = `worktree-operation:${operation.id}`;
        const message = { id, role: 'notice' as const, text: operation.message };
        next.messages = [...next.messages.filter(m => m.id !== id), message];
      }
    } else if ((!operation || operation.state === 'done') && old && !old.archived && worker.state === 'archived') {
      notices.push({ workerId: worker.workerId, title: worker.title, action: 'archive', state: 'done', message: 'Worktree archived' });
    }
    workers[worker.workerId] = next;
  }
  if (snapshot.scope) {
    const present = new Set(snapshot.workers.map(worker => worker.workerId));
    for (const [id, lane] of Object.entries(workers)) {
      if (!lane.registered || lane.computerId !== computerId || !snapshot.scope.repoIds.includes(lane.repoId) || present.has(id)) continue;
      delete workers[id];
      const operation = operations.get(id);
      // Removal is committed before the durable operation's final receipt is written.
      notices.push(operation?.state === 'done' && operation.action === 'delete' ? operation : {
        workerId: id, title: lane.title, action: 'delete', state: 'done', message: 'Worktree deleted',
      });
    }
  }
  return { workers, notices };
}

export function worktreeActivity(operation?: WorktreeOperation): string | undefined {
  if (operation?.state === 'waiting') return operation.action === 'delete'
    ? 'Deletion requested · waiting for work to finish' : 'Archive requested · waiting for work to finish';
  if (operation?.state === 'running') return operation.action === 'delete' ? 'Deleting worktree…' : 'Archiving worktree…';
  return undefined;
}
