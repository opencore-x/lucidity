import type {
  WorkerWorkspace,
  WorkspaceCommand,
  WorkspaceSnapshot,
} from '@lucidity/shared';
import type { WorkerLane } from '../hooks/useWorktrees';
import { pendingSwitch } from './providerHandoff';

export function workspaceLane(
  worker: WorkerWorkspace,
  current?: WorkerLane,
): WorkerLane {
  return {
    ...current,
    workerId: worker.workerId,
    repoId: worker.repoId,
    title: worker.title,
    shortName: worker.shortName ?? current?.shortName,
    brief: worker.brief,
    overview: worker.overview ?? current?.overview,
    messages: current?.messages ?? [],
    branch: worker.branch ?? current?.branch,
    resume:
      current && pendingSwitch(current.messages) && !current.resume
        ? undefined
        : (worker.resume ?? current?.resume),
    archived: worker.state === 'archived',
    registered: true,
    setupState: worker.state,
    setup: worker.setup,
    status:
      worker.state === 'setup_failed'
        ? 'failed'
        : worker.state === 'creating'
          ? 'queued'
          : current?.setupState &&
              current.setupState !== 'ready' &&
              !current.messages.length
            ? 'review'
            : (current?.status ?? 'review'),
    detail: worker.error,
  };
}

/** Publish a local tab before waiting for any network or Git work. Retries keep its identity. */
export async function setupWorktree(
  input: { repoId: string; workerId: string; computerId?: string },
  deps: {
    read: () => WorkerLane | undefined;
    write: (update: (current: WorkerLane | undefined) => WorkerLane) => void;
    request: (command: WorkspaceCommand) => Promise<WorkspaceSnapshot>;
  },
): Promise<void> {
  deps.write((current) => ({
    workerId: input.workerId,
    repoId: input.repoId,
    computerId: input.computerId,
    title: 'New worktree',
    brief: '',
    messages: [],
    ...current,
    setupState: 'creating',
    status: 'queued',
    detail: undefined,
  }));
  try {
    const snapshot = await deps.request({
      action: 'create',
      repoId: input.repoId,
      workerId: input.workerId,
    });
    const worker = snapshot.workers.find(
      (row) => row.workerId === input.workerId && row.repoId === input.repoId,
    );
    if (!worker)
      throw new Error(
        'The computer did not return this worktree. Retry setup.',
      );
    if (deps.read()?.archived) return;
    deps.write((current) => ({
      ...workspaceLane(worker, current),
      computerId: input.computerId,
    }));
  } catch (error) {
    // A list/history refresh may already have confirmed success while this request timed out.
    if (deps.read()?.setupState === 'ready' || deps.read()?.archived) return;
    deps.write((current) => ({
      ...current!,
      setupState: 'setup_failed',
      status: 'failed',
      detail:
        error instanceof Error
          ? error.message
          : 'Worktree setup failed. Retry setup.',
    }));
  }
}
