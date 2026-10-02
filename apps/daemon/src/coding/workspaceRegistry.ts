import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { sessionProvider, type WorkspaceCommand, type WorkspaceSnapshot, type WorkerWorkspace } from '@lucidity/shared';
import { RuntimeStore, conversationKey } from '../runtimeStore.js';
import type { RepoEntry } from '../config.js';
import { LaneQueue } from '../queue.js';
import { resolveRepo } from './repos.js';
import { ensureWorkspace, sessionWorktreePath, workspaceBase, workspaceBranchExists, type Workspace } from './worktree.js';
import type { CodeTurnRequest } from './runCodeTurn.js';

const cities = ['Delhi', 'Chicago', 'San Diego', 'Lisbon', 'Kyoto', 'Oslo', 'Lima', 'Perth'];
type SavedWorker = WorkerWorkspace & { path?: string; sessionCheckout?: boolean; legacy?: boolean; legacyMessages?: NonNullable<WorkspaceSnapshot['legacyMessages']> };

/** Workspace lifetime is independent of runs, provider sessions, PRs, and phone storage. */
export class WorkspaceRegistry {
  private lanes = new LaneQueue();
  constructor(private readonly store: RuntimeStore, private readonly repos: () => RepoEntry[], private readonly baseDir?: string) {}

  private repo(id: string) {
    const repo = resolveRepo(id, this.repos());
    if (!repo) throw new Error('This repository is not available on the paired computer.');
    return repo;
  }
  private public(worker: SavedWorker): WorkerWorkspace {
    const { path: _, legacyMessages: __, sessionCheckout: ___, legacy: ____, ...row } = worker;
    return row;
  }
  list(repoId?: string): WorkerWorkspace[] {
    return this.store.list<SavedWorker>('workers')
      .filter((w) => (!repoId || w.repoId === repoId) && this.repos().some((r) => r.id === w.repoId))
      .map((w) => this.public(w));
  }
  private save(worker: SavedWorker): void {
    this.store.set('workers', worker.workerId, { ...worker, updatedAt: new Date().toISOString() });
  }

  resume(request: CodeTurnRequest): string | undefined {
    if (!request.workerId || request.handoff) return request.resume;
    const worker = this.store.get<SavedWorker>('workers', request.workerId);
    if (!worker || worker.repoId !== request.repoId) return request.resume;
    const runs = this.store.commands(worker.conversationId);
    for (const run of runs.reverse()) {
      const frame = [...run.state.frames].reverse().find((f) => typeof f.sessionId === 'string');
      if (typeof frame?.sessionId === 'string')
        return request.provider && sessionProvider(frame.sessionId) !== request.provider ? undefined : frame.sessionId;
    }
    const resume = worker.resume ?? request.resume;
    return request.provider && sessionProvider(resume) !== request.provider ? undefined : resume;
  }

  async create(repoId: string, workerId: string, title?: string, brief = ''): Promise<WorkerWorkspace> {
    const repo = this.repo(repoId);
    return this.lanes.run(repo.root, async () => {
      const previous = this.store.get<SavedWorker>('workers', workerId);
      if (previous && previous.repoId !== repoId) throw new Error('This worker belongs to another repository.');
      if (previous?.state === 'archived') throw new Error('Restore this worker before continuing.');
      if (previous?.state === 'ready') return this.public(previous);
      const now = new Date().toISOString();
      const worker: SavedWorker = previous ?? {
        workerId, repoId, title: title || cities[this.store.list('workers').length % cities.length]!, brief,
        workspaceId: workerId, conversationId: conversationKey({ kind: 'code', repoId, workerId }),
        state: 'creating', createdAt: now, updatedAt: now,
      };
      this.save({ ...worker, state: 'creating', error: undefined });
      try {
        const gitWorkerId = worker.sessionCheckout ? undefined : workerId;
        const path = sessionWorktreePath(repoId, this.baseDir, gitWorkerId);
        const branchExists = await workspaceBranchExists(repo.root, repoId, gitWorkerId);
        if (worker.legacy && !existsSync(path) && !branchExists)
          throw new Error('The original worker branch and files are missing. Its conversation is preserved; create a new worker for new work.');
        // A known legacy directory is adopted without fetching or resetting it.
        const base = existsSync(path) || branchExists || previous?.baseSha
          ? previous?.baseSha ? { ref: previous.baseRef!, sha: previous.baseSha } : undefined
          : await workspaceBase(repo.root, this.repos().find((r) => r.id === repoId)?.baseRef);
        if (base) this.save({ ...worker, state: 'creating', baseRef: base.ref, baseSha: base.sha });
        const workspace = await ensureWorkspace(repo.root, repoId, { workerId: gitWorkerId, baseDir: this.baseDir, startPoint: base?.sha });
        const ready: SavedWorker = { ...worker, state: 'ready', error: undefined, path: await realpath(workspace.path),
          branch: workspace.branch, ...(base ? { baseRef: base.ref, baseSha: base.sha } : {}) };
        this.save(ready);
        return this.public(ready);
      } catch (error) {
        this.save({ ...worker, state: 'setup_failed', error: error instanceof Error ? error.message : String(error) });
        throw error;
      }
    });
  }

  async prepare(request: CodeTurnRequest): Promise<Workspace> {
    const repo = this.repo(request.repoId);
    let gitWorkerId = request.workerId;
    if (request.workerId) {
      await this.create(request.repoId, request.workerId, undefined, request.prompt);
      const worker = this.store.get<SavedWorker>('workers', request.workerId)!;
      if (worker.sessionCheckout) gitWorkerId = undefined;
      if (!worker.path || !existsSync(worker.path)) {
        this.save({ ...worker, state: 'setup_failed', error: 'Workspace files are missing. Restore or retry setup to recover the branch.' });
        throw new Error('Workspace files are missing. Retry setup to recover the branch.');
      }
    }
    const workspace = await ensureWorkspace(repo.root, request.repoId, {
      mode: request.workerId ? 'worktree' : request.mode, workerId: gitWorkerId, baseDir: this.baseDir,
    });
    this.store.set('workspaces', conversationKey({ ...request, kind: 'code' }), { ...workspace, repoId: request.repoId });
    return workspace;
  }

  async command(command: WorkspaceCommand): Promise<WorkspaceSnapshot> {
    const { action, repoId } = command;
    let workerId = command.workerId;
    if (action === 'list') return { workers: this.list(repoId) };
    if (action === 'import' && repoId && command.legacy?.sessionCheckout) {
      const key = createHash('sha256').update(this.repo(repoId).root).digest('hex');
      workerId = `${key.slice(0, 8)}-${key.slice(8, 12)}-7${key.slice(13, 16)}-8${key.slice(17, 20)}-${key.slice(20, 32)}`;
    }
    if (!repoId || !workerId) throw new Error('Select a repository and worker.');
    this.repo(repoId);
    if (action === 'create') await this.create(repoId, workerId, command.title, command.brief);
    else if (action === 'import') {
      const previous = this.store.get<SavedWorker>('workers', workerId);
      if (previous && previous.repoId !== repoId) throw new Error('This worker belongs to another repository.');
      if (!previous) {
        const now = new Date().toISOString();
        this.save({ workerId, repoId, title: command.title ?? 'Worker', brief: command.brief ?? '',
          workspaceId: workerId, conversationId: conversationKey({ kind: 'code', repoId, workerId }),
          state: 'setup_failed', createdAt: now, updatedAt: now,
          legacyMessages: command.legacy?.messages ?? [], resume: command.legacy?.resume,
          sessionCheckout: command.legacy?.sessionCheckout, legacy: true });
        await this.create(repoId, workerId).catch(() => {});
      }
    } else {
      const worker = this.store.get<SavedWorker>('workers', workerId);
      if (!worker || worker.repoId !== repoId) throw new Error('This worker is not registered in this repository.');
      if (action === 'history') {
        const all = this.store.commands(worker.conversationId);
        const page = all.filter((r) => !command.before || r.request.id < command.before).slice(-10);
        const frames = page.flatMap((r) => r.state.frames);
        const resume = [...frames].reverse().find((f) => typeof f.sessionId === 'string')?.sessionId;
        return { workers: [{ ...this.public(worker), ...(typeof resume === 'string' ? { resume } : {}) }],
          legacyMessages: command.before ? [] : worker.legacyMessages,
          runs: page.map(({ request, state }) => ({ requestId: request.id, prompt: 'prompt' in request ? request.prompt : '', ...('handoff' in request && request.handoff && request.provider ? { handoff: { from: request.handoff.from, to: request.provider } } : {}), frames: state.frames, terminated: state.terminated })),
          ...(page.length === 10 ? { nextBefore: page[0]!.request.id } : {}) };
      }
      if (action === 'archive') {
        if (this.store.commands(worker.conversationId).some((r) => !r.state.terminated))
          throw new Error('Stop this worker and its queued messages before archiving it.');
        this.save({ ...worker, state: 'archived' });
      } else if (action === 'restore') {
        this.save({ ...worker, state: 'creating' });
        await this.create(repoId, workerId);
      }
    }
    return { workers: this.list(repoId) };
  }
}
