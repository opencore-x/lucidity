import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import type { WorkspaceCommand, WorkspaceSnapshot, WorkerWorkspace } from '@lucidity/shared';
import { RuntimeStore, conversationKey } from '../runtimeStore.js';
import type { RepoEntry } from '../config.js';
import { LaneQueue } from '../queue.js';
import { resolveRepo } from './repos.js';
import { ensureWorkspace, sessionWorktreePath, workspaceBase, workspaceBranchExists, type Workspace } from './worktree.js';
import type { CodeTurnRequest } from './runCodeTurn.js';

const cities = ['Delhi', 'Chicago', 'San Diego', 'Lisbon', 'Kyoto', 'Oslo', 'Lima', 'Perth'];
type SavedWorker = WorkerWorkspace & { path?: string; legacyMessages?: NonNullable<WorkspaceSnapshot['legacyMessages']> };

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
    const { path: _, legacyMessages: __, ...row } = worker;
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
        const path = sessionWorktreePath(repoId, this.baseDir, workerId);
        // A known legacy directory is adopted without fetching or resetting it.
        const base = existsSync(path) || await workspaceBranchExists(repo.root, repoId, workerId) || previous?.baseSha
          ? previous?.baseSha ? { ref: previous.baseRef!, sha: previous.baseSha } : undefined
          : await workspaceBase(repo.root, this.repos().find((r) => r.id === repoId)?.baseRef);
        if (base) this.save({ ...worker, state: 'creating', baseRef: base.ref, baseSha: base.sha });
        const workspace = await ensureWorkspace(repo.root, repoId, { workerId, baseDir: this.baseDir, startPoint: base?.sha });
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
    if (request.workerId) {
      await this.create(request.repoId, request.workerId, undefined, request.prompt);
      const worker = this.store.get<SavedWorker>('workers', request.workerId)!;
      if (!worker.path || !existsSync(worker.path)) {
        this.save({ ...worker, state: 'setup_failed', error: 'Workspace files are missing. Restore or retry setup to recover the branch.' });
        throw new Error('Workspace files are missing. Retry setup to recover the branch.');
      }
    }
    const workspace = await ensureWorkspace(repo.root, request.repoId, {
      mode: request.workerId ? 'worktree' : request.mode, workerId: request.workerId, baseDir: this.baseDir,
    });
    this.store.set('workspaces', conversationKey({ ...request, kind: 'code' }), { ...workspace, repoId: request.repoId });
    return workspace;
  }

  async command(command: WorkspaceCommand): Promise<WorkspaceSnapshot> {
    const { action, repoId, workerId } = command;
    if (action === 'list') return { workers: this.list(repoId) };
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
          legacyMessages: command.legacy?.messages ?? [], resume: command.legacy?.resume });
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
          runs: page.map(({ request, state }) => ({ requestId: request.id, prompt: 'prompt' in request ? request.prompt : '', frames: state.frames, terminated: state.terminated })),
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
