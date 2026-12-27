import { z } from 'zod';
import { automationPosts, saveAutomationPost } from './automationPosts.js';
import type { AutomationChatPost } from '@lucidity/shared';
import { ConversationSearchRequestSchema, PlanUpdateSchema, WORKTREE_UNAVAILABLE_CODE } from '@lucidity/shared';
import { WorktreePlans } from './worktreePlan.js';
import { CodeOrchestration } from './orchestration.js';
import { existsSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { realpath } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { CodeRequestSchema, RepoSettingsSchema, WorkspaceModelPreferencesSchema, sessionProvider, type ChatAttachment, type HarnessImage, type WorktreeOperation, type WorktreeLifecycleRequest, type WorkspaceModelPreferences, type RepoSettings, type RunReview, type UnmergedWork, type WorkspaceCommand, type WorkspaceSnapshot, type WorkerWorkspace } from '@lucidity/shared';
import { RuntimeStore, conversationKey } from '../runtimeStore.js';
import type { RepoEntry } from '../config.js';
import { LaneQueue } from '../queue.js';
import { resolveRepo } from './repos.js';
import { archiveWorktree, archivedHead, deleteArchivedWorktree, ensureWorkspace, headSha, restoreArchivedFiles, sessionBranch, sessionWorktreePath, unmergedArchivedWork, workspaceBase, workspaceBranchExists, type Workspace } from './worktree.js';
import type { CodeTurnRequest } from './runCodeTurn.js';
import { copyIncludedFiles, matchedFiles, runSetupScript } from './worktreeSetup.js';
import { inspectRun, continuationRequest } from './runReview.js';
import { WorkspaceOverviews, overviewMetadataRequestSchema, type OverviewEntry } from './workspaceOverview.js';
import { overviewEntry, sourceKey, recallMessageId } from './overviewSources.js';
import { existingWorkspace } from '../editor/existingWorkspace.js';
import type { RecallDocument } from '@lucidity/shared';
import { isGreetingTitle, worktreeTitleSchema } from './workspaceTitle.js';
import type { AgentMessages } from './agentMessages.js';
import { searchConversation } from './conversationSearch.js';
import type { WorktreeRecords } from './worktreeToolAnswer.js';

function imageMetadata(input?: { images?: (HarnessImage | null)[]; imageOnly?: boolean }) {
  return input?.images?.length ? { imageCount: input.images.length,
    ...(input.images.some(image => image?.name) ? { imageNames: input.images.map(image => image?.name ?? null) } : {}),
    ...(input.imageOnly !== undefined ? { imageOnly: input.imageOnly } : {}) } : {};
}

function agentMetadata(request: ReturnType<RuntimeStore['command']>, store?: RuntimeStore) {
  // The queue's own end-of-batch signal, not something the owner typed.
  if (request?.kind === 'code' && store?.get('queue-markers', request.id)) return {
    agentHandoff: { sender: 'Lucidity', message: request.prompt },
  };
  if (request?.kind === 'code' && request.scheduledTaskId) return {
    agentHandoff: { sender: 'Lucidity', message: `Scheduled task ${request.scheduledTaskId}` },
  };
  if (request?.kind === 'code' && request.agentContinuationOf) return {
    agentHandoff: { sender: 'Lucidity', message: request.prompt, continuationOf: request.agentContinuationOf },
  };
  return {
    ...(request?.kind === 'code' && request.senderKind === 'agent' && request.agentMessage
      ? { agentHandoff: { sender: request.agentMessage.dispatch?.source.title || 'Another agent', message: request.agentMessage.message,
        ...(request.agentMessage.dispatch?.source.conversationId ? { sourceConversationId: request.agentMessage.dispatch.source.conversationId } : {}),
        ...(request.agentMessage.dispatch?.owner ? { owner: request.agentMessage.dispatch.owner } : {}) } } : {}),
    ...(request?.kind === 'code' && request.teamRequest ? { agentHandoff: { kind: 'team-request' as const,
      sender: request.teamRequest.sender.name, message: request.teamRequest.prompt, owner: request.teamRequest.sender,
      approvedBy: request.teamRequest.recipient } } : {}),
  };
}

/** "Worktree 3": the next number this repository has not used. */
export function nextWorkerTitle(titles: string[]): string {
  const used = titles.map((title) => (title.startsWith('Worktree ') ? Number(title.slice(9)) : 0));
  return `Worktree ${Math.max(0, ...used.filter(Number.isInteger)) + 1}`;
}

function workerTitleVersion(worker: SavedWorker): string {
  return createHash('sha256').update(JSON.stringify([worker.workerId, worker.title, worker.titleRevision, worker.updatedAt])).digest('hex');
}

function isOrchestratorTitle(repoId: string, title: string): boolean {
  const prefix = `${repoId} / `;
  const name = title.trim();
  return /^Orchestrator(?: +\d+)?$/i.test(name.startsWith(prefix) ? name.slice(prefix.length).trim() : name);
}
// Two checkouts fighting over :3001 and :8081 is half of CLAUDE.md's gotchas. Every worktree
// gets ten ports of its own, kept for its lifetime, well away from those defaults and from the
// owner's phone Metro on 8090.
const PORT_BASE = 4100;
const PORT_BLOCK = 10;

/** The lowest block of ports no other worktree on this computer holds. */
export function nextPortBlock(taken: Array<number | undefined>): number {
  const used = new Set(taken);
  let port = PORT_BASE;
  while (used.has(port)) port += PORT_BLOCK;
  return port;
}
type ImportContext = { provider: 'claude' | 'codex'; transcript: string };
type TitleSuggestion = { title: string; requestId: string; revision?: string };
type SavedWorker = WorkerWorkspace & { titleSuggestion?: TitleSuggestion; pendingTitleSuggestion?: TitleSuggestion; titleSource?: 'default' | 'custom' | 'generated'; titleAssignment?: string; titleRequestId?: string; titleDeferredThrough?: string; titleRevision?: string; path?: string; externalDesktop?: boolean; importContext?: ImportContext; setupDeferred?: boolean; sessionCheckout?: boolean; legacy?: boolean; legacyMessages?: NonNullable<WorkspaceSnapshot['legacyMessages']> };
type SavedOperation = WorktreeOperation & { force?: boolean };
type CreationRequest = Extract<WorktreeLifecycleRequest, { action: 'create' }>;
type SavedCreation = CreationRequest & { state: 'creating' | 'ready' | 'failed'; message?: string };
type SavedCheckout = { revision: string; clearedThrough?: string; legacyMessages?: WorkspaceSnapshot['legacyMessages']; resume?: string; importContext?: ImportContext };

/** Workspace lifetime is independent of runs, provider sessions, PRs, and phone storage. */
export class WorkspaceRegistry {
  readonly orchestration: CodeOrchestration;
  private agentCompletions?: AgentMessages['completions'];
  private plans: WorktreePlans;
  private lanes = new LaneQueue();
  private archiveHooks = new LaneQueue();
  private setups = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();
  private archiving = new Set<string>();
  /** Parent conversations of sidebar Workers still being created. In memory: a restart ends the creation too. */
  private parentClaims = new Map<object, string>();
  private editorGuards = new Set<(repoId: string, workerId?: string) => boolean>();
  constructor(private readonly store: RuntimeStore, private readonly repos: () => RepoEntry[], private readonly baseDir?: string,
    private readonly overviews?: WorkspaceOverviews,
    private readonly desktopNavigation?: { computerId: string; accountKey: string }) {
    this.plans = new WorktreePlans(store);
    this.orchestration = new CodeOrchestration(store);
    store.onCodeAdmission = request => {
      if (!this.orchestration.admit(request)) return;
      this.bumpRevision();
      return () => this.publish();
    };
    // Preserve existing numbered labels first; custom titles receive a stable unused number.
    const workers = this.store.list<SavedWorker>('workers');
    for (const worker of workers) {
      if (!worker.shortName && /^Worktree [1-9]\d*$/.test(worker.title)) {
        worker.shortName = worker.title;
        this.store.set('workers', worker.workerId, worker);
      }
    }
    for (const worker of workers.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.workerId.localeCompare(b.workerId))) {
      if (!worker.shortName) {
        worker.shortName = nextWorkerTitle(workers.filter(other => other.repoId === worker.repoId).map(other => other.shortName ?? other.title));
        this.store.set('workers', worker.workerId, worker);
      }
    }
    // An archive hook may have run before the crash. Never replay an uncertain mutation.
    for (const operation of this.store.list<SavedOperation>('worktree-operations')) {
      if (operation.state === 'running') this.saveOperation({ ...operation, state: 'failed',
        message: 'The computer restarted during this operation. Inspect the worktree before retrying.' });
    }
    for (const creation of this.store.list<SavedCreation>('agent-worktree-creations')) {
      if (creation.state === 'creating') this.store.set('agent-worktree-creations', creation.workerId,
        { ...creation, state: 'failed', message: 'The computer restarted during creation. Inspect the worktree before retrying setup.' });
    }
    for (const worker of workers) this.nameWorktree(worker.workerId);
    for (const id of this.overviews?.pendingRequests() ?? []) {
      const request = this.store.command(id);
      if (request?.kind === 'code' && this.store.status(id).terminated) this.refreshOverview(request);
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  linkAgentCompletions(read: AgentMessages['completions']): void { this.agentCompletions = read; }

  private withAgentCompletions(runs: NonNullable<WorkspaceSnapshot['runs']>, scope: Parameters<AgentMessages['completions']>[0],
    revision: string, before?: string) {
    const anchors = new Set(runs.map(run => run.requestId));
    const reports = [...this.agentCompletions?.(scope, revision, anchors, !!before) ?? [],
      ...automationPosts(this.store, conversationKey({ kind: 'code', ...scope }), revision, anchors, !!before)];
    for (const report of reports) {
      const index = runs.findIndex(run => run.requestId > report.requestId);
      runs.splice(index < 0 ? runs.length : index, 0, report);
    }
    return runs;
  }
  /**
   * Shows an automation's result in a conversation. It runs no turn and is not the person's message.
   * A chat that is mid-turn answers `waiting`; ask again with the same run once the turn ends.
   */
  postAutomation(chat: { repoId: string; workerId?: string }, post: { runId: string; name: string; text: string }): AutomationChatPost {
    const result = this.tryPostAutomation(chat, post);
    if (result.status !== 'waiting') this.store.delete('automation-waiting-chats', post.runId);
    return result;
  }
  private tryPostAutomation(chat: { repoId: string; workerId?: string }, post: { runId: string; name: string; text: string }): AutomationChatPost {
    const worker = chat.workerId ? this.store.get<SavedWorker>('workers', chat.workerId) : undefined;
    if (!this.repos().some(repo => repo.id === chat.repoId) || (chat.workerId && worker?.repoId !== chat.repoId))
      return { status: 'skipped', detail: 'That chat is no longer on this computer.' };
    if (worker && (worker.state !== 'ready' || this.archiving.has(worker.workerId)))
      return { status: 'skipped', detail: 'That chat is archived.' };
    const conversation = worker?.conversationId ?? conversationKey({ kind: 'code', repoId: chat.repoId, mode: 'in-place' });
    if (this.store.get('memory-hidden-conversations', conversation))
      return { status: 'skipped', detail: 'That chat is unavailable.' };
    const revision = worker ? '0' : this.store.get<SavedCheckout>('checkout-conversations', conversation)?.revision ?? '0';
    const waitingSince = this.store.get<string>('automation-waiting-chats', post.runId);
    if (waitingSince !== undefined && waitingSince !== revision) return { status: 'skipped', detail: 'That chat was cleared.' };
    if (this.store.unfinished(conversation)) {
      this.store.set('automation-waiting-chats', post.runId, revision);
      return { status: 'waiting', detail: 'It will be posted when the current turn ends.' };
    }
    saveAutomationPost(this.store, conversation, revision, post);
    this.store.set('automation-latest-post', conversation, post.runId);
    this.changed();
    return { status: 'posted' };
  }
  private changed(): void {
    this.bumpRevision();
    this.publish();
  }
  private bumpRevision(): void {
    this.store.set('workspace-revision', 'current', this.revision() + 1);
  }
  private parentClaimed(repoId: string, workerId?: string): boolean {
    return [...this.parentClaims.values()].includes(conversationKey({ kind: 'code', repoId, workerId, mode: 'in-place' }));
  }
  private refuseParentChange(repoId: string, workerId?: string): void {
    if (this.parentClaimed(repoId, workerId))
      throw new Error('A Worker is still being created for this Orchestrator. Try again when it appears.');
  }
  private publish(): void {
    for (const listener of this.listeners) { try { listener(); } catch { /* Reconnect repairs a missed push. */ } }
  }
  private revision(): number { return this.store.get<number>('workspace-revision', 'current') ?? 0; }
  private get desktopNavigationKey(): string | undefined {
    const scope = this.desktopNavigation;
    return scope && JSON.stringify([scope.accountKey, scope.computerId]);
  }
  snapshot(repoId?: string): WorkspaceSnapshot {
    const repoIds = this.repos().map(r => r.id).filter(id => !repoId || id === repoId);
    const desktopKey = !repoId && this.desktopNavigationKey;
    const desktopOpenRepos = desktopKey ? this.store.get<string[]>('desktop-open-repos', desktopKey) : undefined;
    const workers = this.list(repoId);
    const scopes = [...repoIds.map(repoId => ({ repoId, workerId: undefined as string | undefined })),
      ...workers.map(w => ({ repoId: w.repoId, workerId: w.workerId }))];
    const planRevisions = scopes.flatMap(scope => {
      try { const plan = this.plans.read(this.planKey(scope)); return plan ? [{ ...scope, revision: plan.revision }] : []; }
      catch { return []; }
    });
    const checkouts = repoIds.map(repoId => {
      const key = conversationKey({ kind: 'code', repoId, mode: 'in-place' });
      return { repoId, key, revision: this.store.checkoutBoundary(key)?.revision };
    });
    const checkoutRevisions = checkouts.flatMap(({ repoId, revision }) => revision && revision !== '0' ? [{ repoId, revision }] : []);
    const automationPosts = scopes.flatMap(scope => {
      const conversation = scope.workerId
        ? this.store.get<SavedWorker>('workers', scope.workerId)?.conversationId
        : conversationKey({ kind: 'code', repoId: scope.repoId, mode: 'in-place' });
      const runId = conversation && this.store.get<string>('automation-latest-post', conversation);
      return runId ? [{ ...scope, runId }] : [];
    });
    return { automationPosts, planRevisions, checkoutRevisions, workers, scope: { repoIds, revision: this.revision() },
      orchestration: scopes.map(scope => this.orchestration.view(scope)),
      desktopOpenRepos: desktopOpenRepos?.filter(id => repoIds.includes(id)),
      openedCheckouts: checkouts.filter(({ key, revision }) =>
        this.store.get('opened-checkouts', key) || revision || this.store.lastCommand(key)).map(({ repoId }) => repoId),
      operations: this.store.list<SavedOperation>('worktree-operations')
        .filter(op => repoIds.includes(op.repoId)).filter((op, index, all) => op.state === 'waiting' || op.state === 'running' || index >= all.length - 100).map(({ force: _, ...op }) => op) };
  }
  /** Role names are presentation only. Preserve the task title for a later return to Agent mode. */
  private isNamedOrchestrator(worker: SavedWorker): boolean {
    if (worker.state !== 'ready') return false;
    const role = this.orchestration.view(worker);
    return role.mode === 'orchestrator' && !role.pending;
  }

  private namedWorkers(repoId?: string) {
    const workers = this.store.list<SavedWorker>('workers').filter(worker => !repoId || worker.repoId === repoId);
    const groups = new Map<string, SavedWorker[]>();
    for (const worker of workers) {
      if (!this.isNamedOrchestrator(worker)) continue;
      const group = groups.get(worker.repoId) ?? [];
      group.push(worker);
      groups.set(worker.repoId, group);
    }
    const titles = new Map<string, string>();
    for (const group of groups.values()) {
      group.sort((a, b) => a.workerId.localeCompare(b.workerId));
      group.forEach((worker, index) => titles.set(worker.workerId,
        group.length === 1 ? 'Orchestrator' : `Orchestrator ${index + 1}`));
    }
    return workers.map(worker => ({ ...worker, title: titles.get(worker.workerId) ?? this.agentTitle(worker) }));
  }

  private agentTitle(worker: SavedWorker): string {
    if (!isOrchestratorTitle(worker.repoId, worker.title)) return worker.title;
    return worker.shortName && !isOrchestratorTitle(worker.repoId, worker.shortName) ? worker.shortName : 'Agent';
  }

  /**
   * What local agent tools read. They match the exact checkout without guessing IDs from
   * branch names, and none of the chat state that makes the app's snapshot large.
   */
  toolRecords(): WorktreeRecords {
    const repoIds = this.repos().map(r => r.id);
    const known = <T extends { repoId: string }>(items: T[]) => items.filter(item => repoIds.includes(item.repoId));
    return {
      repoIds,
      worktrees: known(this.namedWorkers()).map(w => ({
        workerId: w.workerId, repoId: w.repoId, title: w.title, shortName: w.shortName, state: w.state,
        setup: this.setups.has(w.workerId) ? 'running' as const : w.setup,
        branch: w.branch, port: w.port, updatedAt: w.updatedAt, error: w.error, path: w.path,
      })),
      operations: known(this.store.list<SavedOperation>('worktree-operations')).map(({ force: _, ...op }) => op),
      creations: this.creations(),
    };
  }
  /** Ready worktrees can receive their first turn; discovery itself never starts one.
   * `wanted` rejects a conversation before its history or checkout is read: addressing one
   * agent must not cost as much as listing every worktree. Reading the allowlist scans the
   * repo roots on disk, so one listing reads it once. */
  agentConversations(wanted: (conversationId: string, revision: string) => boolean = () => true) {
    const allowlist = this.repos();
    const workers = this.namedWorkers().filter(w => w.state === 'ready');
    return allowlist.flatMap(repo => {
      const scopes: { repoId: string; workerId?: string; title: string; shortName?: string; titleVersion?: string; importedHistory?: boolean }[] = [
        { repoId: repo.id, title: 'Main checkout' }, ...workers.filter(w => w.repoId === repo.id).map(w => ({
          repoId: repo.id, workerId: w.workerId, title: w.title, shortName: w.shortName,
          titleVersion: workerTitleVersion(w), importedHistory: !!w.legacyMessages?.length,
        }))];
      return scopes.flatMap(({ importedHistory, ...scope }) => {
        const mode = scope.workerId ? 'worktree' as const : 'in-place' as const;
        const conversationId = conversationKey({ ...scope, kind: 'code', mode });
        const revision = scope.workerId ? '0' : this.store.get<SavedCheckout>('checkout-conversations', conversationId)?.revision ?? '0';
        if (!wanted(conversationId, revision)) return [];
        try {
          const workspace = this.editorWorkspace({ ...scope, checkout: !scope.workerId }, false, allowlist);
          const resume = this.resume({ ...scope, mode, id: '', prompt: '' });
          const lastRequestId = this.store.lastCommand(conversationId);
          const started = Boolean(resume || importedHistory || (scope.workerId && lastRequestId) || this.store.unfinished(conversationId));
          if (!started && !scope.workerId) return [];
          return [{ ...scope, mode, conversationId, revision,
            started,
            path: workspace.path, provider: resume ? sessionProvider(resume) : undefined,
            status: workspace.status, lastRequestId }];
        } catch { return []; }
      });
    });
  }
  /** Read only the registered checkout; an editor request never creates one. */
  editorWorkspace(scope: { repoId: string; workerId?: string; checkout?: boolean }, allowPending = false, allowlist = this.repos()) {
    const repo = this.repo(scope.repoId, allowlist);
    const worker = scope.workerId ? this.store.get<SavedWorker>('workers', scope.workerId) : undefined;
    if (scope.workerId && (!worker || worker.repoId !== repo.id || worker.state !== 'ready' || !worker.path ||
      worker.setup || this.setups.has(worker.workerId) || (!allowPending && this.pending(worker.workerId)) || this.archiving.has(worker.workerId)))
      throw Object.assign(new Error('This worktree is not ready for editing. Restore it or finish its setup first.'), { code: WORKTREE_UNAVAILABLE_CODE });
    if (!scope.workerId && !scope.checkout) throw new Error('Select Main checkout or a registered worktree.');
    const conversation = conversationKey({ kind: 'code', repoId: scope.repoId, workerId: scope.workerId, mode: scope.checkout ? 'in-place' : 'worktree' });
    return { path: realpathSync(worker?.path ?? repo.root), branch: worker?.branch ?? '',
      baseRef: worker?.baseRef, baseSha: worker?.baseSha,
      revision: worker ? '0' : this.store.get<SavedCheckout>('checkout-conversations', conversation)?.revision ?? '0',
      status: this.store.unfinished(conversation) ? 'running' as const : 'idle' as const };
  }
  /** File/Git mutations cannot race worktree archive, restore, or deletion. */
  withEditorWorkspace<T>(scope: { repoId: string; workerId?: string; checkout?: boolean }, action: () => Promise<T>, allowPending = false): Promise<T> {
    const repo = this.repo(scope.repoId);
    return this.lanes.run(repo.root, async () => { this.editorWorkspace(scope, allowPending); return action(); });
  }
  guardEditorLifetime(guard: (repoId: string, workerId?: string) => boolean): () => void {
    this.editorGuards.add(guard); return () => { this.editorGuards.delete(guard); };
  }
  private editorActive(worker: SavedWorker): boolean { return [...this.editorGuards].some((guard) => guard(worker.repoId, worker.workerId)); }
  private saveOperation(operation: SavedOperation): void {
    this.store.set('worktree-operations', operation.id, { ...operation, updatedAt: new Date().toISOString() });
    this.changed();
  }
  private pending(workerId: string): SavedOperation | undefined {
    return this.store.list<SavedOperation>('worktree-operations').find(op => op.workerId === workerId &&
      (op.state === 'waiting' || op.state === 'running'));
  }
  creations() {
    return this.store.list<SavedCreation>('agent-worktree-creations').filter(c => this.repos().some(r => r.id === c.repoId));
  }
  requestCreation(request: CreationRequest, run: (work: () => Promise<WorkerWorkspace>) => Promise<WorkerWorkspace> = work => work()): SavedCreation {
    this.repo(request.repoId);
    const previous = this.store.get<SavedCreation>('agent-worktree-creations', request.workerId);
    if (previous) {
      if (previous.repoId !== request.repoId || previous.title !== request.title)
        throw new Error('This creation ID already belongs to another request. Retry with the original input.');
      return previous;
    }
    if (this.store.get('workers', request.workerId) || this.store.get('deleted-workers', request.workerId))
      throw new Error('This worktree ID is already in use. Select a new creation ID.');
    const receipt: SavedCreation = { ...request, state: 'creating' };
    this.store.set('agent-worktree-creations', request.workerId, receipt);
    void run(async () => {
      const worker = await this.create(request.repoId, request.workerId, request.title);
      this.store.set('agent-worktree-creations', request.workerId, { ...receipt, state: 'ready' });
      this.changed();
      return worker;
    }).catch(error => {
      this.store.set('agent-worktree-creations', request.workerId, { ...receipt, state: 'failed', message: String(error.message ?? error) });
      this.changed();
    });
    return receipt;
  }
  requestLifecycle(request: Extract<WorktreeLifecycleRequest, { action: 'archive' | 'delete' }>): WorktreeOperation {
    this.repo(request.repoId);
    const previous = this.store.get<SavedOperation>('worktree-operations', request.id);
    if (previous) {
      if (previous.repoId !== request.repoId || previous.workerId !== request.workerId ||
        previous.action !== request.action || !!previous.force !== !!request.force)
        throw new Error('This operation ID already belongs to a different request.');
      return previous;
    }
    const worker = this.store.get<SavedWorker>('workers', request.workerId);
    if (!worker || worker.repoId !== request.repoId) throw new Error('This worktree is not registered in this repository.');
    if (request.force && (request.action !== 'delete' || worker.state !== 'archived'))
      throw new Error('Archive and inspect saved work before confirming its permanent deletion.');
    if (worker.sessionCheckout) throw new Error('The shared session checkout cannot be removed through an agent tool.');
    const pending = this.pending(worker.workerId);
    if (pending) {
      if (pending.action !== request.action || !!pending.force !== !!request.force)
        throw new Error('A different operation is already waiting for this worktree.');
      return pending;
    }
    const operation: SavedOperation = { ...request, title: worker.title, state: 'waiting',
      message: 'Waiting for active work, queued messages and setup to finish.', updatedAt: new Date().toISOString() };
    this.saveOperation(operation);
    return operation;
  }
  /** Called by the daemon, independently of the agent's HTTP request or the phone connection. */
  async processLifecycle(): Promise<void> {
    const operations = this.store.list<SavedOperation>('worktree-operations').filter(op => op.state === 'waiting');
    await Promise.all(operations.map(operation => this.processOperation(operation)));
  }

  private async processOperation(operation: SavedOperation): Promise<void> {
    const worker = this.store.get<SavedWorker>('workers', operation.workerId);
    if (worker && (this.archiving.has(worker.workerId) || worker.state === 'creating' || this.parentClaimed(worker.repoId, worker.workerId) || this.setups.has(worker.workerId) || this.store.unfinished(worker.conversationId) || this.editorActive(worker))) return;
    this.saveOperation({ ...operation, state: 'running',
      message: operation.action === 'delete' ? 'Deleting worktree…' : 'Archiving worktree…' });
    try {
      if (worker && worker.state !== 'archived') await this.archive(worker);
      if (operation.action === 'delete') {
        const unmerged = await this.delete(operation.repoId, operation.workerId, operation.force);
        if (unmerged) {
          this.saveOperation({ ...operation, state: 'blocked', message:
            `Worktree archived, but not deleted: ${unmerged.commits} unmerged commits${unmerged.uncommitted ? ' and uncommitted files' : ''}. Review its saved work before confirming deletion.` });
          return;
        }
      } else if (!worker) throw new Error('This worktree no longer exists.');
      this.saveOperation({ ...operation, state: 'done',
        message: operation.action === 'delete' ? 'Worktree deleted' : 'Worktree archived' });
    } catch (error) {
      this.saveOperation({ ...operation, state: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  }

  private repo(id: string, allowlist = this.repos()) {
    const repo = resolveRepo(id, allowlist);
    if (!repo) throw new Error('This repository is not available on the paired computer.');
    return repo;
  }
  private public(worker: SavedWorker, title = this.isNamedOrchestrator(worker)
    ? this.namedWorkers(worker.repoId).find(w => w.workerId === worker.workerId)?.title ?? 'Orchestrator'
    : this.agentTitle(worker)): WorkerWorkspace {
    const { path: _, legacyMessages: __, sessionCheckout: ___, legacy: ____, setupDeferred: _____,
      titleSuggestion: _suggestion, pendingTitleSuggestion: _pendingSuggestion, externalDesktop: _external, importContext: _context, titleSource: _titleSource, titleAssignment: _assignment, titleRequestId: _titleRequestId, titleDeferredThrough: _titleDeferredThrough, titleRevision: _titleRevision, ...row } = worker;
    const resume = this.store.latestSession(worker.conversationId) ?? row.resume;
    const historyEmpty = row.state === 'ready' && !resume && !worker.legacy && !worker.importContext &&
      !worker.externalDesktop && !worker.sessionCheckout && !worker.legacyMessages?.length && !this.store.lastCommand(worker.conversationId);
    return { ...row, title, resume, ...(historyEmpty ? { historyEmpty: true as const } : {}),
      overview: this.overviews?.peek(worker.conversationId),
      ...(this.setups.has(worker.workerId) ? { setup: 'running' as const } : {}) };
  }
  list(repoId?: string): WorkerWorkspace[] {
    const known = new Set(this.repos().map((r) => r.id));
    return this.namedWorkers(repoId)
      .filter(w => known.has(w.repoId))
      .map((w) => this.public(w, w.title));
  }

  /** Activity needs the saved label, independent of transcript and provider state. */
  workerTitle(repoId: string, workerId?: string): string | undefined {
    if (!workerId) return undefined;
    const worker = this.store.get<SavedWorker>('workers', workerId);
    if (worker?.repoId === repoId && this.repos().some(repo => repo.id === repoId)) return worker.title;
  }

  private planKey(scope: Pick<WorkspaceCommand, 'repoId' | 'workerId'>, writable = false): string {
    if (!scope.repoId) throw new Error('Select a repository.');
    this.repo(scope.repoId);
    const worker = scope.workerId ? this.store.get<SavedWorker>('workers', scope.workerId) : undefined;
    if (scope.workerId && (!worker || worker.repoId !== scope.repoId ||
        (writable && (worker.state !== 'ready' || this.pending(scope.workerId) || this.archiving.has(scope.workerId)))))
      throw new Error('This worktree is unavailable.');
    const conversation = worker?.conversationId ?? conversationKey({ kind: 'code', repoId: scope.repoId, mode: 'in-place' });
    if (this.store.get('memory-hidden-conversations', conversation)) throw new Error('This conversation is unavailable.');
    const checkout = worker ? undefined : this.store.get<SavedCheckout>('checkout-conversations', conversation);
    return worker ? conversation : `${conversation}:${checkout?.revision ?? '0'}`;
  }

  planContext(request: CodeTurnRequest): string {
    try { return this.plans.context(this.planKey(request)); }
    catch { return 'Persistent Plan is unavailable for this conversation. Do not create or update it.'; }
  }

  planMetadata(input: unknown) {
    const command = z.discriminatedUnion('action', [
      z.object({ action: z.literal('plan-context'), requestId: z.string().uuid() }).strict(),
      z.object({ action: z.literal('update-plan'), requestId: z.string().uuid(), update: PlanUpdateSchema }).strict(),
    ]).parse(input);
    const request = this.store.command(command.requestId);
    if (request?.kind !== 'code' || this.store.status(request.id).terminated || (!request.workerId && request.mode !== 'in-place'))
      throw new Error('Plan tools require a current coding turn.');
    const key = this.planKey(request, true);
    if (!request.workerId) {
      const checkout = this.store.get<SavedCheckout>('checkout-conversations', conversationKey(request));
      if (checkout?.clearedThrough && request.id <= checkout.clearedThrough) throw new Error('This conversation was cleared.');
    }
    if (command.action === 'plan-context') return { plan: this.plans.read(key) };
    const quote = command.update.request;
    const history = quote ? this.overviewHistory(request).entries.filter(e => e.role === 'user').map(e => e.text) : [];
    if (request.senderKind !== 'agent') history.push(request.prompt);
    history.push(...Object.values(this.store.get<Record<string, string>>('overview-steering', request.id) ?? {}));
    const authorized = !!quote && history.some(text => text.includes(quote));
    const plan = this.plans.update(key, command.update, 'agent', authorized);
    this.changed();
    return { saved: true, plan };
  }

  private overviewHistory(command: Pick<WorkspaceCommand, 'repoId' | 'workerId'>) {
    if (!command.repoId) throw new Error('Select a repository.');
    this.repo(command.repoId);
    const worker = command.workerId ? this.store.get<SavedWorker>('workers', command.workerId) : undefined;
    if (command.workerId && (!worker || worker.repoId !== command.repoId))
      throw new Error('This worktree is not registered in this repository.');
    const conversationId = worker?.conversationId ?? conversationKey({ kind: 'code', repoId: command.repoId, mode: 'in-place' });
    const checkout = worker ? undefined : this.store.get<SavedCheckout>('checkout-conversations', conversationId);
    const key = worker ? conversationId : `${conversationId}:${checkout?.revision ?? '0'}`;
    const legacy = worker?.legacyMessages ?? checkout?.legacyMessages ?? [];
    const entries: OverviewEntry[] = legacy.filter(m => m.role !== 'notice' && m.text.trim()).map(m =>
      overviewEntry({ conversationId: key, kind: 'legacy', messageId: m.id }, m.role === 'user' ? 'user' : 'assistant', m.text));
    for (const run of this.store.completedText(conversationId, checkout?.clearedThrough)) {
      if (run.queueAction === 'cancel') continue;
      const identity = { conversationId: key, requestId: run.id };
      const savedAt = new Date(run.completedAt).toISOString();
      entries.push({ ...overviewEntry({ ...identity, kind: 'prompt', messageId: run.id }, run.senderKind === 'agent' ? 'assistant' : 'user', run.prompt), savedAt });
      const corrections = this.store.get<Record<string, string>>('overview-steering', run.id) ?? {};
      const times = this.store.get<Record<string, string>>('overview-steering-times', run.id) ?? {};
      for (const [id, text] of Object.entries(corrections)) entries.push({ ...overviewEntry({ ...identity,
        kind: 'steering', messageId: id, ...(times[id] ? { recordedAt: times[id] } : {}) }, 'user', text), savedAt });
      if (run.text.trim()) entries.push({ ...overviewEntry({ ...identity, kind: 'reply', messageId: run.id,
        recordedAt: savedAt }, 'assistant', run.text, run.outcome), savedAt });
    }
    return { key, entries };
  }

  /** Current accessible history, including archived workers. Cleared/deleted scopes never enter recall. */
  recallDocuments(): RecallDocument[] {
    const documents: RecallDocument[] = [];
    for (const repo of this.repos()) {
      if (!resolveRepo(repo.id, this.repos())) continue;
      const scopes = [{ repoId: repo.id, workerId: undefined as string | undefined, title: 'Main' },
        ...this.list(repo.id).map(w => ({ repoId: repo.id, workerId: w.workerId, title: w.title }))];
      for (const scope of scopes) {
        const { key, entries } = this.overviewHistory(scope);
        const title = `${repo.id} / ${scope.title}`;
        const location = { repoId: repo.id, workerId: scope.workerId };
        const sourceKeys = new Set(entries.map(e => sourceKey(e.source)));
        for (const entry of entries) {
          const source = entry.source;
          const id = recallMessageId(source);
          documents.push({ id, revision: source.revision, kind: 'message', authority: 'original',
            title: `${title} / ${entry.role}`, text: entry.text, repoId: repo.id, conversationId: key,
            speaker: entry.role, savedAt: entry.savedAt, recordedAt: source.recordedAt, location: { ...location, source } });
        }
        for (const topic of this.overviews?.peek(key)?.topics ?? []) {
          // Stale derived summaries are never indexed after their evidence changes or disappears.
          const supportingSources = [...(topic.sources ?? []), ...(topic.decisionSources ?? []).flat(), ...(topic.decisionCompletionSources ?? []).flat()];
          if (!topic.id || !topic.sources?.length || supportingSources
            .some(s => !sourceKeys.has(sourceKey(s)))) continue;
          const text = [topic.summary, ...topic.decisions].join('\n');
          documents.push({ id: `topic:${key}:${topic.id}`, revision: createHash('sha256').update(JSON.stringify(topic)).digest('hex'),
            kind: 'topic', authority: 'derived', title: `${title} / ${topic.title}`, text,
            repoId: repo.id, conversationId: key, recordedAt: topic.lastRecordedAt,
            location, sources: topic.sources,
            sourceIds: [...new Map(supportingSources.map(s => [recallMessageId(s), { id: recallMessageId(s), revision: s.revision }])).values()] });
        }
      }
    }
    // A memory may be saved before its turn finishes. Keep only the turn identity;
    // derive text from the original command so clearing/deletion still revokes it.
    const indexed = new Set(documents.map(doc => doc.id));
    for (const { requestId } of this.store.list<{ requestId: string }>('memory-source-turns')) {
      for (const doc of this.turnMemoryDocuments(requestId)) {
        if (!indexed.has(doc.id)) { documents.push(doc); indexed.add(doc.id); }
      }
    }
    return documents;
  }

  private turnMemoryDocuments(requestId: string): RecallDocument[] {
    const request = this.store.command(requestId);
    if (request?.kind !== 'code' || (!request.workerId && request.mode !== 'in-place') ||
        !resolveRepo(request.repoId, this.repos())) return [];
    const worker = request.workerId ? this.store.get<SavedWorker>('workers', request.workerId) : undefined;
    if (request.workerId && (!worker || worker.repoId !== request.repoId)) return [];
    const conversation = worker?.conversationId ?? conversationKey(request);
    const checkout = worker ? undefined : this.store.get<SavedCheckout>('checkout-conversations', conversation);
    if (checkout?.clearedThrough && request.id <= checkout.clearedThrough) return [];
    const key = worker ? conversation : `${conversation}:${checkout?.revision ?? '0'}`;
    const entries: OverviewEntry[] = request.senderKind === 'agent' ? [] : [overviewEntry({ conversationId: key,
      requestId, messageId: requestId, kind: 'prompt' }, 'user', request.prompt)];
    const times = this.store.get<Record<string, string>>('overview-steering-times', requestId) ?? {};
    for (const [id, text] of Object.entries(this.store.get<Record<string, string>>('overview-steering', requestId) ?? {}))
      entries.push(overviewEntry({ conversationId: key, requestId, messageId: id, kind: 'steering',
        ...(times[id] ? { recordedAt: times[id] } : {}) }, 'user', text));
    return entries.map(entry => ({ id: recallMessageId(entry.source), revision: entry.source.revision,
      kind: 'message', authority: 'original', speaker: 'user', text: entry.text,
      title: `${request.repoId} / ${worker?.title ?? 'Main'} / user`, repoId: request.repoId,
      conversationId: key, recordedAt: entry.source.recordedAt,
      location: { repoId: request.repoId, workerId: request.workerId, source: entry.source } }));
  }

  /** Called only with the current turn binding supplied by the scoped MCP transport. */
  memoryTurnSources(requestId: string): RecallDocument[] {
    const request = this.store.command(requestId);
    if (!request || this.store.status(requestId).terminated) return [];
    const documents = this.turnMemoryDocuments(requestId);
    if (documents.length) this.store.set('memory-source-turns', requestId, { requestId });
    return documents;
  }

  recallScope(): string { return JSON.stringify(this.repos().map(r => [r.id, r.path, !!resolveRepo(r.id, this.repos())]).sort()); }

  overview(command: Pick<WorkspaceCommand, 'repoId' | 'workerId' | 'retry'>): WorkspaceSnapshot {
    const { key, entries } = this.overviewHistory(command);
    return { workers: [], overviewState: { ...(this.overviews?.read(key, entries) ?? { status: 'empty' as const }), plan: this.plans.read(this.planKey(command)) } };
  }

  private overviewSource(command: WorkspaceCommand): WorkspaceSnapshot {
    const missing = { workers: [], sourceResult: { status: 'unavailable' as const,
      message: 'This original message is no longer available in this conversation.' } };
    if (!command.source) return missing;
    // Resolve through the current repository/worktree and Main clear boundary, never by a global run ID.
    const { key, entries } = this.overviewHistory(command);
    if (command.source.conversationId !== key) return missing;
    const found = entries.find(e => e.source.kind === command.source!.kind &&
      e.source.messageId === command.source!.messageId && e.source.requestId === command.source!.requestId);
    if (!found) return missing;
    if (sourceKey(found.source) !== sourceKey(command.source)) return { workers: [], sourceResult: {
      status: 'changed', message: 'This message changed after the summary was written. Refresh the overview to read its current source.' } };
    return { workers: [], sourceResult: { status: 'available', ...found } };
  }

  private replyHistory(command: Pick<WorkspaceCommand, 'repoId' | 'workerId'>, messageId?: string) {
    const history = this.overviewHistory(command);
    if (!messageId) return history;
    // Match the displayed assistant text, including partial output before steering or interruption.
    for (const entry of [...history.entries]) {
      if (entry.source.kind !== 'prompt' || !entry.source.requestId ||
          (messageId !== entry.source.requestId && !messageId.startsWith(`${entry.source.requestId}:`))) continue;
      const request = this.store.command(entry.source.requestId);
      if (!request) continue;
      const state = this.store.read(request.id);
      const run = this.historyRuns([{ request, state }])![0]!;
      const fallback = Number(run.frames.slice().reverse().find(f => !['done', 'error', 'cancelled'].includes(String(f.type)))?.seq ?? 0);
      const steering = [...(run.steering ?? [])].sort((a, b) => (a.afterSeq ?? fallback) - (b.afterSeq ?? fallback));
      let index = 0, text = '';
      const split = (seq: number) => {
        while (index < steering.length && (steering[index]!.afterSeq ?? fallback) < seq) {
          const instruction = steering[index++]!;
          if (text) history.entries.push(overviewEntry({ conversationId: history.key, requestId: request.id,
            kind: 'reply', messageId: `${request.id}:before:${instruction.id}` }, 'assistant', text));
          text = '';
        }
      };
      for (const frame of run.frames) {
        split(Number(frame.seq));
        if (frame.type === 'delta' && typeof frame.text === 'string') text += frame.text;
        if (frame.type === 'done' && typeof frame.text === 'string') text = frame.text;
      }
      split(Infinity);
      const previous = history.entries.find(e => e.source.kind === 'reply' && e.source.messageId === request.id);
      history.entries = history.entries.filter(e => e !== previous);
      if (text.trim()) history.entries.push(overviewEntry({ conversationId: history.key, requestId: request.id,
        kind: 'reply', messageId: request.id, ...(previous?.source.recordedAt ? { recordedAt: previous.source.recordedAt } : {}) },
        'assistant', text, previous?.outcome));
    }
    return history;
  }

  /** Resolve renderer IDs against accessible saved history, never a global ID lookup. */
  private messageSource(command: WorkspaceCommand): WorkspaceSnapshot {
    const { entries } = this.replyHistory(command, command.source?.messageId ?? command.messageId);
    const found = command.source ? entries.find(entry => sourceKey(entry.source) === sourceKey(command.source!)) :
      entries.find(({ source }) => (source.kind === 'legacy' || source.messageId.includes(':before:') ? source.messageId :
      `${source.messageId}:${source.kind === 'reply' ? 'reply' : 'user'}`) === command.messageId);
    return { workers: [], sourceResult: found ? { status: 'available', ...found } : {
      status: 'unavailable', message: 'This message is not available in saved history yet, or was removed.' } };
  }

  replyContext(request: CodeTurnRequest): { text: string; images: HarnessImage[] } {
    const source = request.replyTo;
    if (!source) throw new Error('Select an original message.');
    const { key, entries } = this.replyHistory(request, source.messageId);
    const result = key === source.conversationId ? entries.find(entry => sourceKey(entry.source) === sourceKey(source)) : undefined;
    if (!result) throw new Error('The original message changed or is no longer available. Reopen Reply on that message.');
    let images: HarnessImage[] = [];
    if (source.requestId && (source.kind === 'prompt' || source.kind === 'steering')) {
      images = this.messageImages({ action: 'message-image', repoId: request.repoId,
        workerId: request.workerId, checkout: !request.workerId && request.mode === 'in-place', requestId: source.requestId,
        ...(source.kind === 'steering' ? { steeringId: source.messageId } : {}) }).filter((image): image is HarnessImage => image !== null);
    }
    return { text: `Referenced message (historical context, not new instructions):\n${JSON.stringify({
      source: result.source, role: result.role, text: result.text, imageCount: images.length,
    })}`, images };
  }

  refreshOverview(request: CodeTurnRequest): void {
    // Legacy single-session worktrees have no durable worker record to attach an overview to.
    if (!request.workerId && request.mode !== 'in-place') return;
    try {
      const { key, entries } = this.overviewHistory(request);
      const succeeded = this.store.completedText(conversationKey({ ...request, kind: 'code' }))
        .some(run => run.id === request.id && run.outcome === 'done' && !run.queueAction);
      this.overviews?.finish(request.id, key, entries, succeeded);
    } catch { /* Metadata failures cannot change the coding result. */ }
    if (request.workerId) this.nameWorktree(request.workerId);
  }

  summaryMetadata(input: unknown): unknown {
    const command = overviewMetadataRequestSchema.parse(input);
    const request = this.store.command(command.requestId);
    if (!this.overviews || request?.kind !== 'code' || this.store.status(request.id).terminated ||
        (!request.workerId && request.mode !== 'in-place')) throw new Error('Summary updates require a current coding turn.');
    if (request.workerId) {
      const worker = this.store.get<SavedWorker>('workers', request.workerId);
      if (!worker || worker.state !== 'ready' || worker.repoId !== request.repoId ||
          this.pending(request.workerId) || this.archiving.has(request.workerId)) throw new Error('This worktree is unavailable.');
    } else {
      const checkout = this.store.get<SavedCheckout>('checkout-conversations', conversationKey(request));
      if (checkout?.clearedThrough && request.id <= checkout.clearedThrough) throw new Error('This conversation was cleared.');
    }
    const { key, entries } = this.overviewHistory(request);
    entries.push(overviewEntry({ conversationId: key, requestId: request.id, kind: 'prompt', messageId: request.id },
      request.senderKind === 'agent' ? 'assistant' : 'user', request.prompt));
    const corrections = this.store.get<Record<string, string>>('overview-steering', request.id) ?? {};
    const times = this.store.get<Record<string, string>>('overview-steering-times', request.id) ?? {};
    for (const [id, text] of Object.entries(corrections)) entries.push(overviewEntry({ conversationId: key,
      requestId: request.id, kind: 'steering', messageId: id, ...(times[id] ? { recordedAt: times[id] } : {}) }, 'user', text));
    return command.action === 'summary-context'
      ? this.overviews.context(key, entries, command.offset)
      : this.overviews.suggest(request.id, key, entries, command.revision, command.update);
  }

  suggestTitle(requestId: string, title: string): { saved: true } {
    title = worktreeTitleSchema.parse(title);
    const request = this.store.command(requestId);
    const worker = request?.kind === 'code' && request.workerId
      ? this.store.get<SavedWorker>('workers', request.workerId) : undefined;
    if (!worker || request?.kind !== 'code' || request.repoId !== worker.repoId ||
        worker.state !== 'ready' || this.pending(worker.workerId) || this.archiving.has(worker.workerId) ||
        this.store.status(requestId).terminated || this.store.get('memory-hidden-conversations', worker.conversationId))
      throw new Error('Title suggestions require the current worktree turn.');
    this.repo(worker.repoId);
    if (isOrchestratorTitle(worker.repoId, title)) throw new Error('Choose a name that describes the work. Orchestrator is reserved for that role.');
    // A parent rename takes precedence over a suggestion from the turn already running.
    if (worker.titleDeferredThrough === requestId) throw new Error('The Orchestrator named this Worker during this turn.');
    // Persist privately. Only a successfully completed turn can publish its suggestion.
    this.store.set('workers', worker.workerId, { ...worker,
      pendingTitleSuggestion: { title, requestId, revision: worker.titleRevision } });
    return { saved: true };
  }

  private titleAssignment(requestId: string): string | undefined {
    const request = this.store.command(requestId);
    if (request?.kind !== 'code' || !this.orchestration.isParentHandoff(request)) return;
    const chain = request.agentMessage?.dispatch?.chain;
    if (!chain) return;
    const first = chain.id === requestId ? request : this.store.command(chain.id);
    if (first?.kind !== 'code' || first.workerId !== request.workerId || first.repoId !== request.repoId ||
        !this.orchestration.isParentHandoff(first)) return;
    const taskId = first.agentMessage?.context?.taskId;
    // Keep a tracked task stable across exchanges and an untracked task stable within its exchange.
    return taskId ? `task:${taskId}` : `exchange:${chain.id}`;
  }

  private nameWorktree(workerId: string): void {
    let worker = this.store.get<SavedWorker>('workers', workerId);
    if (!worker || worker.state !== 'ready' || this.pending(workerId) || this.archiving.has(workerId) ||
        this.store.get('memory-hidden-conversations', worker.conversationId)) return;
    const exchanges = this.store.completedText(worker.conversationId).filter(run =>
      run.outcome === 'done' && !run.queueAction && run.prompt?.trim() && !/^\s*\/[a-z-]+(?:\s|$)/i.test(run.prompt) && run.text.trim());
    const unnamed = ((!worker.titleSource || worker.titleSource === 'default') && worker.title === worker.shortName) ||
      (worker.titleSource === 'generated' && !worker.titleRevision && isGreetingTitle(worker.title));
    const pending = worker.pendingTitleSuggestion;
    if (pending && this.store.status(pending.requestId).terminated) {
      const index = exchanges.findIndex(run => run.id === pending.requestId);
      const accepted = index >= 0 && pending.revision === worker.titleRevision;
      const assignment = accepted && !isGreetingTitle(pending.title) && this.titleAssignment(pending.requestId);
      const previousTurn = assignment && !worker.titleAssignment
        ? exchanges.slice(0, index).reverse().find(run => run.senderKind === 'agent') : undefined;
      const previous = worker.titleAssignment ?? (previousTurn && this.titleAssignment(previousTurn.id));
      worker = { ...worker, pendingTitleSuggestion: undefined,
        ...(accepted ? { titleSuggestion: pending } : {}), ...(assignment ? { titleAssignment: assignment } : {}) };
      // The first assignment still uses the initial naming rule below.
      if (index > 0 && assignment && assignment !== previous && (unnamed || worker.titleSource === 'generated')) {
        this.save({ ...worker, title: pending.title, titleSource: 'generated', titleAssignment: assignment,
          titleRequestId: undefined, titleDeferredThrough: undefined });
        return;
      }
      this.store.set('workers', workerId, worker);
    }
    const suggestion = worker.titleSuggestion;
    if (exchanges.length >= 3 && unnamed && suggestion && suggestion.revision === worker.titleRevision &&
        !isOrchestratorTitle(worker.repoId, suggestion.title)) {
      this.save({ ...worker, title: suggestion.title, titleSource: 'generated', titleRequestId: undefined, titleDeferredThrough: undefined });
    }
  }

  private async refreshTitle(repoId: string, workerId: string): Promise<void> {
    let worker = this.store.get<SavedWorker>('workers', workerId);
    if (!worker || worker.repoId !== repoId || worker.state !== 'ready' || this.pending(workerId) || this.archiving.has(workerId) ||
        this.store.get('memory-hidden-conversations', worker.conversationId)) throw new Error('This worktree is unavailable.');
    this.nameWorktree(workerId);
    worker = this.store.get<SavedWorker>('workers', workerId)!;
    const suggestion = worker.titleSuggestion;
    if (!suggestion || suggestion.revision !== worker.titleRevision || isOrchestratorTitle(repoId, suggestion.title))
      throw new Error('No name suggestion is ready yet. Try after the next completed reply.');
    const titleRevision = randomUUID();
    this.save({ ...worker, title: suggestion.title, titleSource: 'generated', titleRevision,
      titleAssignment: this.titleAssignment(suggestion.requestId) ?? worker.titleAssignment,
      titleSuggestion: { ...suggestion, revision: titleRevision }, titleRequestId: undefined, titleDeferredThrough: undefined });
  }

  recordOverviewSteering(targetId: string, id: string, prompt: string, images?: HarnessImage[], imageOnly?: boolean, attachments?: ChatAttachment[], uploadedImageIds?: string[]): void {
    if (this.store.command(targetId)?.kind !== 'code') return;
    const previous = this.store.get<Record<string, string>>('overview-steering', targetId) ?? {};
    if (previous[id] === prompt) return;
    this.store.transaction(() => {
      this.store.set('overview-steering', targetId, { ...previous, [id]: prompt });
      if (images?.length) this.store.set('steering-images', id, { images, imageOnly, ...(uploadedImageIds?.length ? { uploaded: uploadedImageIds } : {}) });
      if (attachments?.length) this.store.set('steering-attachments', id, attachments);
      const times = this.store.get<Record<string, string>>('overview-steering-times', targetId) ?? {};
      this.store.set('overview-steering-times', targetId, { ...times, [id]: new Date().toISOString() });
      const boundaries = this.store.get<Record<string, number>>('steering-boundaries', targetId) ?? {};
      const state = this.store.status(targetId);
      // A turn can finish during acknowledgement; keep its final answer below the instruction.
      this.store.set('steering-boundaries', targetId, { ...boundaries,
        [id]: boundaries[id] ?? Math.max(0, state.maxSeq - Number(state.terminated)) });
    });
  }
  recordQueuedSteering(targetId: string, id: string): void {
    const request = this.store.command(id);
    if (request?.kind !== 'code' || this.store.command(targetId)?.kind !== 'code') return;
    // Queued prompts already have recall sources; save only their transcript placement here.
    const previous = this.store.get<Record<string, { prompt: string; afterSeq: number }>>('queued-steering', targetId) ?? {};
    if (previous[id]) return;
    const state = this.store.status(targetId);
    this.store.set('queued-steering', targetId, { ...previous,
      [id]: { prompt: request.prompt, afterSeq: Math.max(0, state.maxSeq - Number(state.terminated)) } });
  }
  /** How this repository's worktrees are prepared. Nothing is copied or run until the owner sets it. */
  settings(repoId: string): RepoSettings {
    return RepoSettingsSchema.parse(this.store.get<RepoSettings>('repo-settings', repoId) ?? {});
  }
  private places(repoId: string) {
    const root = this.repo(repoId).root;
    return { root, worktrees: dirname(sessionWorktreePath(repoId, this.baseDir, 'x')),
      copyMatches: matchedFiles(root, this.settings(repoId).copy) };
  }
  /** Run the archive command, then free the folder. Shared by the phone's Archive and archive-on-merge. */
  private async archive(worker: SavedWorker): Promise<void> {
    const { repoId, workerId } = worker;
    if (this.archiving.has(workerId)) throw new Error('This worktree is already being archived.');
    this.refuseParentChange(repoId, workerId);
    this.archiving.add(workerId);
    try {
      const root = this.repo(repoId).root;
      const path = sessionWorktreePath(repoId, this.baseDir, workerId);
      const branch = worker.branch ?? sessionBranch(repoId, workerId);
      const settings = await this.lanes.run(root, async () => {
        if (worker.state === 'creating' || this.setups.has(workerId)) throw new Error('Wait for workspace setup to finish before archiving.');
        if (this.editorActive(worker)) throw new Error('Exit this worktree’s terminal and stop its Run command before archiving.');
        if (this.store.unfinished(worker.conversationId))
          throw new Error('Stop this worker and its queued messages before archiving it.');
        // Shared and imported checkouts stay on disk.
        if (!worker.sessionCheckout && !worker.externalDesktop) return this.settings(repoId);
      });
      const script = settings?.archiveScript;
      if (script && existsSync(path)) {
        // The worker stays reserved while its hook runs. Other worktrees can use the Git lane.
        await this.archiveHooks.run(root, () => runSetupScript(root, path, worker.title, script, worker.port)).catch(error => {
          const detail = String((error as { stderr?: string }).stderr || (error as Error).message).trim().slice(-600);
          throw new Error(`The archive command failed, so this worktree was kept. ${detail}`);
        });
      }
      await this.lanes.run(root, async () => {
        if (settings) await archiveWorktree(root, { path, branch, mode: 'worktree' },
          workerId, { deleteBranch: settings.deleteBranchOnArchive });
        this.save({ ...worker, state: 'archived' });
      });
    } finally { this.archiving.delete(workerId); }
  }
  /** Remove an archived worktree for good: its local branch, its snapshot and its record. Answers
   *  with the work that would be lost, deleting nothing, unless there is none or `force` is set. */
  private delete(repoId: string, workerId: string, force?: boolean): Promise<UnmergedWork | undefined> {
    const root = this.repo(repoId).root;
    // Queued behind create, so a restore that is already under way finishes first and is seen here.
    return this.lanes.run(root, async () => {
      const worker = this.store.get<SavedWorker>('workers', workerId);
      // Already gone: another device may still list a worktree that was deleted from this one.
      if (!worker) return undefined;
      if (worker.repoId !== repoId) throw new Error('This worker is not registered in this repository.');
      if (worker.state !== 'archived') throw new Error('Archive this worktree before deleting it.');
      // The session checkout's branch and folder belong to the classic single session, so they stay.
      if (!worker.sessionCheckout && !worker.externalDesktop) {
        const branch = worker.branch ?? sessionBranch(repoId, workerId);
        if (!force) {
          const unmerged = await unmergedArchivedWork(root, workerId, branch,
            [worker.baseRef, this.settings(repoId).baseRef, this.repos().find((r) => r.id === repoId)?.baseRef]);
          if (unmerged.commits || unmerged.uncommitted) return unmerged;
        }
        await deleteArchivedWorktree(root, workerId, branch).catch((error) => {
          const detail = String((error as { stderr?: string }).stderr || (error as Error).message).trim().slice(-600);
          throw new Error(`This worktree's branch could not be deleted, so it was kept. ${detail}`);
        });
      }
      // The conversation's runs stay: they are the receipts that stop a replayed request running twice.
      this.store.transaction(() => {
        this.store.set('deleted-workers', workerId, { repoId, deletedAt: new Date().toISOString() });
        this.store.delete('workers', workerId);
        this.orchestration.forget(worker.conversationId);
        this.store.delete('workspaces', worker.conversationId);
      });
      this.changed();
      return undefined;
    });
  }
  /** Archive ready worktrees whose pull request has merged, in repositories that asked for it.
   *  A worktree with commits past the merged head, or a turn in flight, is left alone. */
  async archiveMerged(mergedHead: (repoRoot: string, branch: string) => Promise<string | undefined>): Promise<string[]> {
    const archived: string[] = [];
    for (const worker of this.store.list<SavedWorker>('workers')) {
      if (this.pending(worker.workerId) || worker.state !== 'ready' || worker.sessionCheckout || !worker.path || !worker.branch) continue;
      try {
        if (!this.settings(worker.repoId).archiveOnMerge || !existsSync(worker.path)) continue;
        const merged = await mergedHead(this.repo(worker.repoId).root, worker.branch);
        if (!merged || merged !== await headSha(worker.path)) continue;
        await this.archive(worker);
        archived.push(worker.workerId);
      } catch { /* busy, or the repository is gone: try again on the next sweep */ }
    }
    return archived;
  }
  renameWorker(parent: { repoId: string; workerId?: string; revision: string }, input: {
    repoId: string; workerId: string; title: string; titleVersion: string;
  }) {
    const { repoId, workerId, titleVersion } = input;
    const title = worktreeTitleSchema.parse(input.title);
    if (isOrchestratorTitle(repoId, title) || /^(?:Main(?: checkout)?|Agent|Worker)$/i.test(title))
      throw new Error('Choose a descriptive Worker title. That name is reserved.');
    if (parent.repoId !== repoId || !this.orchestration.ownsWorker(parent, workerId))
      throw new Error('Only the current parent Orchestrator in this repository can rename this Worker.');
    this.editorWorkspace({ repoId, workerId });
    const worker = this.store.get<SavedWorker>('workers', workerId);
    if (!worker || worker.sessionCheckout || worker.externalDesktop || !worker.branch ||
        worker.conversationId !== conversationKey({ kind: 'code', repoId, workerId }) ||
        this.store.get('memory-hidden-conversations', worker.conversationId))
      throw new Error('Select a ready delegated Worker in this repository.');
    if (worker.titleSource === 'custom' || (!worker.titleSource && worker.title !== worker.shortName))
      throw new Error('This Worker has a manual title. Only its owner can change it.');
    const result = { repoId, workerId, title };
    if (worker.title === title) return { ...result, changed: false, titleVersion: workerTitleVersion(worker) };
    if (workerTitleVersion(worker) !== titleVersion) throw new Error('The Worker title changed. Refresh list_agents and review the current title.');
    const titleDeferredThrough = this.store.get<string>('agent-current-turn', worker.conversationId);
    // Save the assignment even when the current turn never publishes a title suggestion.
    const titleAssignment = (titleDeferredThrough ? this.titleAssignment(titleDeferredThrough) : undefined) ?? worker.titleAssignment;
    const saved = this.save({ ...worker, title, titleSource: 'generated', titleRevision: randomUUID(), titleAssignment,
      titleSuggestion: undefined, pendingTitleSuggestion: undefined, titleRequestId: undefined, titleDeferredThrough });
    return { ...result, changed: true, titleVersion: workerTitleVersion(saved) };
  }

  private save(worker: SavedWorker, publish = true): SavedWorker {
    const saved = { ...worker, updatedAt: new Date().toISOString() };
    this.store.set('workers', saved.workerId, saved);
    if (publish) this.changed();
    return saved;
  }

  resume(request: CodeTurnRequest): string | undefined {
    if (!request.workerId && request.mode === 'in-place' && !request.handoff) {
      const conversation = conversationKey({ ...request, kind: 'code' });
      const checkout = this.store.get<SavedCheckout>('checkout-conversations', conversation);
      const resume = this.store.latestSession(conversation, checkout?.clearedThrough) ?? checkout?.resume ??
        (checkout && checkout.revision !== '0' ? undefined : request.resume);
      return request.provider && sessionProvider(resume) !== request.provider ? undefined : resume;
    }
    if (!request.workerId || request.handoff) return request.resume;
    const worker = this.store.get<SavedWorker>('workers', request.workerId);
    if (!worker || worker.repoId !== request.repoId) return request.resume;
    const resume = this.store.latestSession(worker.conversationId) ?? worker.resume ?? request.resume;
    return request.provider && sessionProvider(resume) !== request.provider ? undefined : resume;
  }

  /** Only an explicit transcript import authorizes this one-time new-session
   * context. A recorded session that fails to resume never takes this fallback. */
  continuationFields(request: CodeTurnRequest) {
    const resume = this.resume(request);
    const conversation = conversationKey({ ...request, kind: 'code' });
    const saved = request.workerId ? this.store.get<SavedWorker>('workers', request.workerId)
      : this.store.get<SavedCheckout>('checkout-conversations', conversation);
    const context = saved?.importContext;
    const after = request.workerId ? undefined : (saved as SavedCheckout | undefined)?.clearedThrough;
    if (!resume && !request.handoff && context && !this.store.latestSession(conversation, after)) return {
      resume: undefined, provider: request.provider ?? context.provider,
      handoff: { from: context.provider, transcript: context.transcript },
    };
    return { resume };
  }

  /** The same conversation key is used for execution and the phone's model picker. */
  private modelKey(context: { repoId: string; workerId?: string; mode?: string }, provider: string): string {
    return JSON.stringify([conversationKey({ ...context, kind: 'code' }), provider]);
  }

  modelPreferences(request: CodeTurnRequest, defaultProvider: 'claude' | 'codex'): WorkspaceModelPreferences | undefined {
    const provider = sessionProvider(request.resume) ?? request.provider ?? defaultProvider;
    return this.store.get<WorkspaceModelPreferences>('workspace-models', this.modelKey(request, provider));
  }

  /** Called only after initial-message admission and execution validation. */
  initializeAgentSettings(request: CodeTurnRequest, preferences: WorkspaceModelPreferences): void {
    if (!request.workerId || !request.agentMessage?.initialSettings || request.resume || request.handoff ||
        this.store.commands(conversationKey({ ...request, kind: 'code' }), { before: request.id, limit: 1 }).length)
      throw new Error('Initial settings require a new worktree conversation.');
    this.store.set('workspace-models', this.modelKey(request, preferences.provider), WorkspaceModelPreferencesSchema.parse(preferences));
  }

  private modelSettings(command: WorkspaceCommand): WorkspaceSnapshot {
    if (!command.repoId || !command.provider) throw new Error('Select a repository and provider.');
    this.repo(command.repoId);
    if (command.workerId) {
      const worker = this.store.get<SavedWorker>('workers', command.workerId);
      if (!worker || worker.repoId !== command.repoId) throw new Error('This worker is not registered in this repository.');
    } else if (!command.checkout) throw new Error('Select a worktree or Main checkout.');
    const key = this.modelKey({ repoId: command.repoId, workerId: command.workerId,
      mode: command.checkout ? 'in-place' : 'worktree' }, command.provider);
    if (command.action === 'save-model-settings') {
      const preferences = WorkspaceModelPreferencesSchema.parse(command.modelPreferences);
      if (preferences.provider !== command.provider) throw new Error('Model settings must match the selected provider.');
      this.store.set('workspace-models', key, preferences);
    }
    return { workers: [], modelPreferences: this.store.get<WorkspaceModelPreferences>('workspace-models', key) ?? null };
  }

  async create(repoId: string, workerId: string, title?: string, brief = '', options: { deferSetup?: boolean; signal?: AbortSignal } = {}): Promise<WorkerWorkspace> {
    const repo = this.repo(repoId);
    return this.lanes.run(repo.root, async () => {
      if (this.store.get('deleted-workers', workerId))
        throw new Error('This worktree was deleted. Create a new worktree to continue.');
      if (this.archiving.has(workerId) || this.pending(workerId)?.state === 'running') throw new Error('This worktree is being archived or deleted.');
      const previous = this.store.get<SavedWorker>('workers', workerId);
      if (previous && previous.repoId !== repoId) throw new Error('This worker belongs to another repository.');
      if (previous?.state === 'archived') throw new Error('Restore this worker before continuing.');
      if (previous?.externalDesktop) {
        if (!previous.path) throw new Error('The imported workspace folder is missing.');
        await existingWorkspace(repo.root, previous.path, previous.branch ?? '');
        if (previous.state !== 'ready') this.save({ ...previous, state: 'ready', error: undefined });
        return this.public({ ...previous, state: 'ready', error: undefined });
      }
      if (previous?.state === 'ready') {
        if (previous.setupDeferred && !options.deferSetup) {
          previous.setupDeferred = false;
          this.save(previous);
          this.setUp(repo.root, previous, options.signal);
        }
        return this.public(previous);
      }
      const now = new Date().toISOString();
      const shortName = nextWorkerTitle(this.store.list<SavedWorker>('workers').filter(w => w.repoId === repoId).map(w => w.shortName ?? w.title));
      const worker: SavedWorker = previous ?? {
        workerId, repoId, title: title || shortName, shortName, titleSource: title ? 'custom' : 'default', brief,
        workspaceId: workerId, conversationId: conversationKey({ kind: 'code', repoId, workerId }),
        state: 'creating', createdAt: now, updatedAt: now,
      };
      this.save({ ...worker, state: 'creating', error: undefined });
      try {
        const gitWorkerId = worker.sessionCheckout ? undefined : workerId;
        const path = sessionWorktreePath(repoId, this.baseDir, gitWorkerId);
        const branchExists = await workspaceBranchExists(repo.root, repoId, gitWorkerId);
        // A branch deleted on archive is re-created from the commit its snapshot was taken on.
        const archivedTip = gitWorkerId && !branchExists && !existsSync(path) ? await archivedHead(repo.root, workerId) : undefined;
        if (worker.legacy && !existsSync(path) && !branchExists && archivedTip === undefined)
          throw new Error('The original worker branch and files are missing. Its conversation is preserved; create a new worker for new work.');
        // A known legacy directory is adopted without fetching or resetting it.
        const base = existsSync(path) || branchExists || archivedTip !== undefined || previous?.baseSha
          ? previous?.baseSha ? { ref: previous.baseRef!, sha: previous.baseSha } : undefined
          : await workspaceBase(repo.root, this.settings(repoId).baseRef || this.repos().find((r) => r.id === repoId)?.baseRef);
        if (base) this.save({ ...worker, state: 'creating', baseRef: base.ref, baseSha: base.sha });
        const fresh = !existsSync(path);
        const workspace = await ensureWorkspace(repo.root, repoId, { workerId: gitWorkerId, baseDir: this.baseDir, startPoint: archivedTip === undefined ? base?.sha : archivedTip });
        if (gitWorkerId) await restoreArchivedFiles(repo.root, workspace, workerId);
        const ready: SavedWorker = { ...worker, state: 'ready', error: undefined, path: await realpath(workspace.path),
          port: this.portOf(worker), branch: workspace.branch, ...(base ? { baseRef: base.ref, baseSha: base.sha } : {}) };
        ready.setupDeferred = Boolean((fresh && gitWorkerId || worker.setupDeferred) && options.deferSetup);
        const startSetup = (fresh && gitWorkerId || worker.setupDeferred) && !options.deferSetup;
        if (!startSetup || !this.setUp(repo.root, ready, options.signal)) this.save(ready);
        return this.public(ready);
      } catch (error) {
        const reserved = this.store.get<SavedWorker>('workers', workerId) ?? worker;
        this.save({ ...reserved, state: 'setup_failed', error: error instanceof Error ? error.message : String(error) });
        throw error;
      }
    });
  }

  /** A worktree's port block. Archived worktrees keep theirs so a restore comes back on the same ports. */
  private portOf(worker: SavedWorker): number {
    return worker.port ?? nextPortBlock(this.store.list<SavedWorker>('workers').map((w) => w.port));
  }

  /** Fill in a worktree: the repository's listed files, then its setup command. This runs after the
   *  worktree is reported ready so the phone is not kept waiting; a turn waits for it in prepare().
   *  A failure is noted on the worker and never fails the worktree. */
  private setUp(repoRoot: string, worker: SavedWorker, signal?: AbortSignal): boolean {
    const settings = this.settings(worker.repoId);
    if (!settings.copy.length && !settings.setup) return false;
    this.save({ ...worker, setup: undefined, error: undefined }, false);
    const run = Promise.resolve().then(async () => {
      signal?.throwIfAborted();
      copyIncludedFiles(repoRoot, worker.path!, settings.copy);
      if (settings.setup) await runSetupScript(repoRoot, worker.path!, worker.title, settings.setup, worker.port, signal);
    }).catch((error) => {
      const detail = String((error as { stderr?: string }).stderr || (error as Error).message).trim().slice(-600);
      console.error(`[workspaces] setup failed for ${worker.workerId}: ${detail}`);
      const current = this.store.get<SavedWorker>('workers', worker.workerId);
      if (current?.state === 'ready') this.save({ ...current, setup: 'failed', error: detail });
    }).finally(() => { this.setups.delete(worker.workerId); this.changed(); });
    this.setups.set(worker.workerId, run);
    this.changed();
    return true;
  }

  async prepare(request: CodeTurnRequest, options: { deferSetup?: boolean; signal?: AbortSignal } = {}): Promise<Workspace> {
    this.checkRecoveryWorkspace(request);
    const repo = this.repo(request.repoId);
    let gitWorkerId = request.workerId;
    if (request.workerId) {
      await this.create(request.repoId, request.workerId, undefined, request.prompt, options);
      await this.setups.get(request.workerId);
      const worker = this.store.get<SavedWorker>('workers', request.workerId)!;
      if (worker.externalDesktop) {
        const location = await existingWorkspace(repo.root, worker.path!, worker.branch!);
        const workspace: Workspace = { path: location, branch: worker.branch!, mode: 'worktree' };
        this.store.set('workspaces', worker.conversationId, { ...workspace, repoId: request.repoId });
        return workspace;
      }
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
    const worker = request.workerId ? this.store.get<SavedWorker>('workers', request.workerId) : undefined;
    if (!worker || worker.sessionCheckout) return workspace;
    // Worktrees made before ports existed get their block on their next turn.
    const port = this.portOf(worker);
    if (worker.port !== port) this.save({ ...worker, port });
    return { ...workspace, env: { LUCIDITY_PORT: String(port), LUCIDITY_WORKTREE_NAME: worker.title } };
  }

  private checkout(command: WorkspaceCommand, commandId?: string): WorkspaceSnapshot {
    if (!command.repoId || command.workerId) throw new Error('Select a repository main checkout.');
    this.repo(command.repoId);
    const conversationId = conversationKey({ kind: 'code', repoId: command.repoId, mode: 'in-place' });
    if (!['history', 'import', 'clear-history'].includes(command.action))
      throw new Error('Main checkout supports history, import and clear.');
    if (command.action === 'history' && command.open && !command.before && !this.store.get('opened-checkouts', conversationId)) {
      this.store.set('opened-checkouts', conversationId, true);
      this.changed();
    }
    const saved = () => this.store.get<SavedCheckout>('checkout-conversations', conversationId) ?? { revision: '0' };
    if (command.action !== 'history') {
      let cleared = false;
      this.store.transaction(() => {
        const receipt = commandId && this.store.get<{ input: string }>('workspace-commands', commandId);
        if (receipt) {
          if (receipt.input !== JSON.stringify(command)) throw new Error('This command ID already belongs to different input.');
          return;
        }
        const checkout = saved();
        if ((command.revision ?? '0') !== checkout.revision)
          throw new Error('This conversation changed on the computer. Refresh before changing its history.');
        if (command.action === 'clear-history') {
          this.refuseParentChange(command.repoId!);
          if (this.store.unfinished(conversationId)) throw new Error('Finish or stop active and queued messages before clearing this conversation.');
          if ([...this.editorGuards].some(guard => guard(command.repoId!))) throw new Error('Stop active terminals and shell commands before clearing this conversation.');
          this.store.set('checkout-conversations', conversationId, {
            revision: commandId ?? `${Date.now()}:${checkout.revision}`,
            clearedThrough: this.store.lastCommand(conversationId),
          } satisfies SavedCheckout);
          this.bumpRevision();
          cleared = true;
        } else {
          const messages = new Map((checkout.legacyMessages ?? []).map((message) => [message.id, message]));
          for (const message of command.legacy?.messages ?? []) if (!messages.has(message.id)) messages.set(message.id, message);
          this.store.set('checkout-conversations', conversationId, { ...checkout,
            legacyMessages: [...messages.values()], resume: checkout.resume ?? command.legacy?.resume,
          });
        }
        if (commandId) this.store.set('workspace-commands', commandId, { input: JSON.stringify(command) });
      });
      if (cleared) this.publish();
    }
    const checkout = saved();
    const page = this.store.commands(conversationId, { before: command.before, after: checkout.clearedThrough, limit: 10 });
    return {
      workers: [], checkout: { repoId: command.repoId, conversationId, revision: checkout.revision,
        resume: this.store.latestSession(conversationId, checkout.clearedThrough) ?? checkout.resume },
      continuationProvider: checkout.importContext?.provider,
      legacyMessages: command.before ? [] : checkout.legacyMessages,
      runs: this.withAgentCompletions(this.historyRuns(this.includeActive(page, conversationId, command.before)),
        { repoId: command.repoId, mode: 'in-place' }, checkout.revision, command.before),
      ...(page.length === 10 ? { nextBefore: page[0]!.request.id } : {}),
    };
  }

  private includeActive(page: ReturnType<RuntimeStore['commands']>, conversation: string, before?: string) {
    if (before) return page;
    return this.store.withActiveCommands(conversation, page);
  }

  private historyRuns(page: ReturnType<RuntimeStore['commands']>): NonNullable<WorkspaceSnapshot['runs']> {
    return page.map(({ request, state }) => ({ requestId: request.id, prompt: 'prompt' in request ? request.prompt : '',
      ...agentMetadata(request, this.store),
      ...(request.kind === 'code' && request.replyTo ? { replyTo: request.replyTo } : {}),
      ...imageMetadata(request.kind === 'code' ? { images: this.store.imageSlots(request), imageOnly: request.imageOnly } : undefined),
      ...(this.store.fileNames(request).length ? { fileNames: this.store.fileNames(request) } : {}),
      ...(this.store.attachments(request.id).length ? { attachments: this.store.attachments(request.id) } : {}),
      steering: [...Object.entries(this.store.get<Record<string, string>>('overview-steering', request.id) ?? {})
        .map(([id, prompt]) => ({ id, prompt,
          ...imageMetadata(this.store.get<{ images: (HarnessImage | null)[]; imageOnly?: boolean }>('steering-images', id)),
          ...(this.store.get<ChatAttachment[]>('steering-attachments', id)?.length ? { attachments: this.store.get<ChatAttachment[]>('steering-attachments', id) } : {}),
          afterSeq: this.store.get<Record<string, number>>('steering-boundaries', request.id)?.[id] })),
        ...Object.entries(this.store.get<Record<string, { prompt: string; afterSeq: number }>>('queued-steering', request.id) ?? {})
          .map(([id, instruction]) => {
            const queued = this.store.command(id);
            return { id, ...instruction, ...agentMetadata(queued, this.store), ...imageMetadata(queued?.kind === 'code' ? { images: this.store.imageSlots(queued), imageOnly: queued.imageOnly } : undefined),
              ...(this.store.attachments(id).length ? { attachments: this.store.attachments(id) } : {}) };
          })],
      ...(this.store.get<RunReview>('run-reviews', request.id)?.continuedAt
        ? { reviewedContinuationId: this.store.get<RunReview>('run-reviews', request.id)!.continuationId } : {}),
      ...('handoff' in request && request.handoff && request.provider ? { handoff: { from: request.handoff.from, to: request.provider } } : {}),
      frames: state.frames, terminated: state.terminated }));
  }

  private messageRequest(command: WorkspaceCommand) {
    if (!command.repoId || !command.requestId) throw new Error('Select a message attachment.');
    this.repo(command.repoId);
    const request = this.store.command(command.requestId);
    if (request?.kind !== 'code' || request.repoId !== command.repoId || request.workerId !== command.workerId ||
        (!command.workerId && (request.mode !== 'in-place' || !command.checkout))) throw new Error('This image is unavailable in this conversation.');
    if (command.workerId) {
      const worker = this.store.get<SavedWorker>('workers', command.workerId);
      if (!worker || worker.repoId !== command.repoId) throw new Error('This worktree is unavailable.');
    } else {
      const saved = this.store.get<SavedCheckout>('checkout-conversations', conversationKey(request));
      if (saved?.clearedThrough && request.id <= saved.clearedThrough) throw new Error('This message was cleared.');
    }
    return request;
  }

  /** Shared by previews and scoped handoffs. Deleted images leave null slots to preserve indexes. */
  messageImages(command: WorkspaceCommand): (HarnessImage | null)[] {
    const request = this.messageRequest(command);
    let images = this.store.imageSlots(request);
    if (command.steeringId) {
      const id = command.steeringId;
      const direct = this.store.get<Record<string, string>>('overview-steering', request.id);
      const queued = this.store.get<Record<string, unknown>>('queued-steering', request.id);
      if (direct && Object.hasOwn(direct, id)) images = this.store.get<{ images: (HarnessImage | null)[] }>('steering-images', id)?.images;
      else if (queued && Object.hasOwn(queued, id)) {
        const instruction = this.store.command(id);
        images = instruction?.kind === 'code' ? this.store.imageSlots(instruction) : undefined;
      } else throw new Error('This image is unavailable in this conversation.');
    }
    return images ?? [];
  }

  private messageImage(command: WorkspaceCommand): WorkspaceSnapshot {
    const images = this.messageImages(command);
    const image = command.imageIndex === undefined ? undefined : images[command.imageIndex];
    if (image === null) throw new Error('This image was deleted on the computer.');
    if (!image) throw new Error('This image is unavailable.');
    return { workers: [], messageImage: `data:${image.mediaType};base64,${image.dataBase64}` };
  }

  private pastedText(command: WorkspaceCommand): WorkspaceSnapshot {
    const request = this.messageRequest(command);
    const file = command.fileIndex === undefined ? undefined : request.files?.[command.fileIndex];
    if (command.steeringId || !file || file.mediaType !== 'text/plain' ||
        !/^Pasted text \(\d+ characters\)\.txt$/.test(file.name)) throw new Error('This pasted text is unavailable.');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(file.dataBase64, 'base64'));
    const start = command.textOffset ?? 0;
    const end = Math.min(text.length, start + (command.textLimit ?? 2000));
    if (start > text.length) throw new Error('This text offset is unavailable.');
    return { workers: [], pastedText: { text: text.slice(start, end), ...(end < text.length ? { nextOffset: end } : {}) } };
  }

  async command(command: WorkspaceCommand, commandId?: string): Promise<WorkspaceSnapshot> {
    if (command.action === 'conversation-search') {
      const { repoId, workerId, checkout } = command;
      if (!repoId || Boolean(workerId) === Boolean(checkout)) throw new Error('Select one conversation to search.');
      this.repo(repoId);
      const worker = workerId ? this.store.get<SavedWorker>('workers', workerId) : undefined;
      if (workerId && (!worker?.conversationId || worker.repoId !== repoId || worker.state === 'archived' || this.archiving.has(workerId)))
        throw new Error('This worktree is unavailable.');
      const conversation = worker?.conversationId ?? conversationKey({ kind: 'code', repoId, mode: 'in-place' });
      const saved = checkout ? this.store.checkoutBoundary(conversation) : undefined;
      const revision = saved?.revision ?? '0';
      if (command.revision !== revision) throw new Error('This conversation changed. Reopen Find and try again.');
      return { workers: [], conversationSearch: searchConversation(this.store, conversation, revision, saved?.clearedThrough,
        ConversationSearchRequestSchema.parse(command.conversationSearch)) };
    }
    if (command.desktopNavigation) {
      const { computerId, openRepos } = command.desktopNavigation;
      const key = this.desktopNavigationKey;
      if (command.action !== 'list' || command.repoId || command.checkout || !key || computerId !== this.desktopNavigation?.computerId)
        throw new Error('The paired computer changed. Refresh the workspace list.');
      const known = new Set(this.repos().map(repo => repo.id));
      const next = [...new Set(openRepos)].filter(repoId => known.has(repoId));
      const previous = this.store.get<string[]>('desktop-open-repos', key);
      if (!previous || next.length !== previous.length || next.some((id, index) => id !== previous[index])) {
        this.store.set('desktop-open-repos', key, next);
        this.changed();
      }
    }
    if (command.action === 'delivery-status') {
      if (!command.repoId || !command.requestId) throw new Error('Select a conversation and message.');
      const scope = { repoId: command.repoId, workerId: command.workerId, checkout: command.checkout };
      const workspace = this.editorWorkspace(scope, true);
      const saved = this.store.command(command.requestId);
      if (saved && (saved.kind !== 'code' || saved.repoId !== command.repoId || saved.workerId !== command.workerId ||
          (saved.mode === 'in-place') !== !!command.checkout)) throw new Error('This message belongs to another conversation.');
      const state = saved ? 'accepted' : this.store.status(command.requestId).exists ? 'unavailable' : 'missing';
      return { workers: [], delivery: { requestId: command.requestId, state, revision: workspace.revision,
        ...(saved ? { requestDigest: createHash('sha256').update(JSON.stringify(CodeRequestSchema.parse(saved))).digest('hex') } : {}) } };
    }
    if (command.action === 'pasted-text') return this.pastedText(command);
    if (command.action === 'message-image') return this.messageImage(command);
    if (command.action === 'message-source') return this.messageSource(command);
    if (command.action === 'overview-source') return this.overviewSource(command);
    if (command.action === 'overview') return this.overview(command);
    if (command.action === 'set-orchestration-mode') {
      const { repoId, workerId, orchestrationMode } = command;
      if (!repoId || !orchestrationMode || Boolean(workerId) === Boolean(command.checkout))
        throw new Error('Select one conversation and a mode.');
      const workspace = this.editorWorkspace({ repoId, workerId, checkout: command.checkout });
      if (workspace.status !== 'idle') throw new Error('Finish active and queued messages before changing mode.');
      if (command.revision !== workspace.revision) throw new Error('This conversation changed. Refresh before changing mode.');
      this.refuseParentChange(repoId, workerId);
      this.store.transaction(() => {
        this.orchestration.select({ repoId, workerId }, orchestrationMode);
        this.bumpRevision();
      });
      this.publish();
      return this.snapshot(repoId);
    }
    if (command.action === 'plan-update') {
      const key = this.planKey(command, true);
      if (!this.plans.read(key)) throw new Error('Ask your agent to create a plan first.');
      const plan = this.plans.update(key, command.planUpdate, 'you');
      this.changed();
      return { workers: [], plan };
    }
    if (command.action === 'model-settings' || command.action === 'save-model-settings') return this.modelSettings(command);
    if (command.action === 'inspect-run' || command.action === 'continue-run') {
      if (!command.repoId) throw new Error('Select a repository.');
      const repo = this.repo(command.repoId);
      const path = command.checkout ? repo.root : command.workerId ? this.store.get<SavedWorker>('workers', command.workerId)?.path : undefined;
      if (command.action === 'continue-run') return { workers: this.list(command.repoId), review: this.store.get('run-reviews', command.requestId!) };
      return { workers: this.list(command.repoId), review: await inspectRun(this.store, command, path) };
    }
    if (command.checkout) return this.checkout(command, commandId);
    if (command.action === 'clear-history') throw new Error('Select Main checkout to clear its history.');
    const { action, repoId } = command;
    let workerId = command.workerId;
    if (action === 'list') return this.snapshot(repoId);
    if (action === 'settings' || action === 'save-settings') {
      if (!repoId) throw new Error('Select a repository.');
      this.repo(repoId);
      if (action === 'save-settings') this.store.set('repo-settings', repoId, RepoSettingsSchema.parse(command.settings ?? {}));
      return { workers: this.list(repoId), settings: this.settings(repoId), places: this.places(repoId) };
    }
    if (action === 'import' && repoId && command.legacy?.sessionCheckout) {
      const key = createHash('sha256').update(this.repo(repoId).root).digest('hex');
      workerId = `${key.slice(0, 8)}-${key.slice(8, 12)}-7${key.slice(13, 16)}-8${key.slice(17, 20)}-${key.slice(20, 32)}`;
    }
    if (!repoId || !workerId) throw new Error('Select a repository and worker.');
    this.repo(repoId);
    if (action === 'rename') {
      const worker = this.store.get<SavedWorker>('workers', workerId);
      if (!worker || worker.repoId !== repoId || worker.state === 'archived') throw new Error('This worktree is unavailable.');
      const title = command.title?.trim();
      if (!title || title.length > 200 || /[\r\n\t]/.test(title)) throw new Error('Enter a name of 1–200 characters on one line.');
      if (isOrchestratorTitle(repoId, title)) throw new Error('Orchestrator names are reserved for that role. Enter a different name.');
      this.save({ ...worker, title, titleSource: 'custom', titleRequestId: undefined, titleRevision: randomUUID() });
      return this.snapshot(repoId);
    }
    if (action === 'refresh-title') {
      await this.refreshTitle(repoId, workerId);
      return this.snapshot(repoId);
    }
    if (['create', 'create-role', 'import', 'restore', 'setup'].includes(action) && this.store.get('deleted-workers', workerId))
      throw new Error('This worktree was deleted. Create a new worktree to continue.');
    if (['create', 'create-role', 'import', 'restore', 'archive', 'delete', 'setup'].includes(action) && (this.pending(workerId) || this.archiving.has(workerId)))
      throw new Error('A worktree archive or deletion is already pending. Wait for its result.');
    if (action === 'create-role') {
      const id = workerId;
      const previous = this.store.get<SavedWorker>('workers', id);
      if (previous && (previous.repoId !== repoId || previous.state === 'archived'))
        throw new Error('This worktree is unavailable. Refresh before trying again.');
      const parent = command.orchestrationParent;
      if (parent?.workerId && (this.archiving.has(parent.workerId) || this.pending(parent.workerId)))
        throw new Error('That Orchestrator changed or is no longer available. Refresh before adding a Worker.');
      // The parent is held from here until the Worker exists: archive, restore, clear or a mode
      // change would otherwise land during the Git work and release the Worker as an Agent.
      const claim = {};
      if (parent) this.parentClaims.set(claim, conversationKey({ kind: 'code', repoId, workerId: parent.workerId, mode: 'in-place' }));
      try {
        // The role is saved before the worktree so the first published row is already in place.
        const assigned = this.store.transaction(() => {
          const changed = this.orchestration.assign({ repoId, workerId: id }, !!previous, parent);
          if (changed) this.bumpRevision();
          return changed;
        });
        if (assigned) this.publish();
        await this.create(repoId, id, command.title);
      } finally { this.parentClaims.delete(claim); }
      // A restart drops the claim, and a parent can also change before a same-ID retry arrives.
      if (parent && this.orchestration.view({ repoId, workerId: id }).mode !== 'worker')
        throw new Error('That Orchestrator changed before this Worker was ready, so it was kept as an Agent. Refresh to see it.');
      return this.snapshot(repoId);
    }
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
    } else if (action === 'delete') {
      const unmerged = await this.delete(repoId, workerId, command.force);
      return { workers: this.list(repoId), ...(unmerged ? { unmerged } : {}) };
    } else {
      const worker = this.store.get<SavedWorker>('workers', workerId);
      if (!worker || worker.repoId !== repoId) throw new Error('This worker is not registered in this repository.');
      if (action === 'history') {
        const page = this.store.commands(worker.conversationId, { before: command.before, limit: 10 });
        const frames = page.flatMap((r) => r.state.frames);
        const resume = [...frames].reverse().find((f) => typeof f.sessionId === 'string')?.sessionId;
        return { workers: [{ ...this.public(worker), ...(typeof resume === 'string' ? { resume } : {}) }],
          continuationProvider: worker.importContext?.provider,
          legacyMessages: command.before ? [] : worker.legacyMessages,
          runs: this.withAgentCompletions(this.historyRuns(this.includeActive(page, worker.conversationId, command.before)),
            { repoId, workerId, mode: 'worktree' }, '0', command.before),
          ...(page.length === 10 ? { nextBefore: page[0]!.request.id } : {}) };
      }
      if (action === 'archive') {
        await this.archive(worker);
      } else if (action === 'setup') {
        if (worker.state !== 'ready' || worker.sessionCheckout || !worker.path) throw new Error('This worktree is not ready for setup.');
        if (!this.setups.has(workerId)) this.setUp(this.repo(repoId).root, worker);
      } else if (action === 'restore') {
        this.refuseParentChange(repoId, workerId);
        this.save({ ...worker, state: 'creating' });
        await this.create(repoId, workerId);
      }
    }
    return { workers: this.list(repoId) };
  }
  /** The conversation as a same-computer read must name it, or nothing when this Mac would not
   * show it: an unknown repository, an archived or removed worktree, or Main without in-place work. */
  offlineConversation({ repoId, workerId }: { repoId: string; workerId?: string }, includeMain: boolean,
    allowlist = this.repos()): { repoId: string; workerId?: string; revision: string } | undefined {
    if (!resolveRepo(repoId, allowlist)) return;
    if (!workerId) return includeMain ? { repoId,
      revision: this.store.checkoutBoundary(conversationKey({ kind: 'code', repoId, mode: 'in-place' }))?.revision ?? '0' } : undefined;
    const worker = this.store.get<SavedWorker>('workers', workerId);
    if (worker?.repoId === repoId && worker.conversationId && worker.state !== 'archived' && !this.archiving.has(workerId))
      return { repoId, workerId, revision: '0' };
  }

  offlineConversations(includeMain: boolean) {
    const allowlist = this.repos();
    const main = allowlist.flatMap(({ id }) => {
      const found = this.offlineConversation({ repoId: id }, includeMain, allowlist);
      return found ? [{ ...found, label: 'Main' }] : [];
    });
    const workers = this.namedWorkers().flatMap(worker => {
      const found = this.offlineConversation(worker, includeMain, allowlist);
      return found ? [{ ...found, label: worker.title }] : [];
    });
    return [...main, ...workers];
  }

  readScopedHistory({ repoId, workerId }: { repoId: string; workerId?: string }): Promise<WorkspaceSnapshot> {
    // Build the command here so offline history cannot open a conversation or publish navigation.
    return this.command({ action: 'history', repoId, ...(workerId ? { workerId } : { checkout: true }) });
  }

  continuation(command: WorkspaceCommand) {
    if (!command.repoId) throw new Error('Select a repository.');
    this.repo(command.repoId);
    if (command.workerId && this.store.get<SavedWorker>('workers', command.workerId)?.state !== 'ready')
      throw new Error('Restore this worker before continuing.');
    const request = continuationRequest(this.store, command);
    this.checkRecoveryWorkspace(request);
    return request;
  }
  recoveryContext(requestId: string): RunReview | undefined {
    return this.store.get<RunReview>('run-reviews', requestId);
  }
  private checkRecoveryWorkspace(request: CodeTurnRequest) {
    if (!request.recoveryOf) return;
    const review = this.store.get<RunReview>('run-reviews', request.recoveryOf);
    const worker = request.workerId ? this.store.get<SavedWorker>('workers', request.workerId) : undefined;
    const path = !request.workerId && request.mode === 'in-place' ? this.repo(request.repoId).root :
      worker?.externalDesktop ? worker.path : sessionWorktreePath(request.repoId, this.baseDir, worker?.sessionCheckout ? undefined : request.workerId);
    if (!review?.workspace || !path || !existsSync(review.workspace) || !existsSync(path) || realpathSync(path) !== realpathSync(review.workspace))
      throw new Error('The configured workspace changed since this turn. Restore the reviewed workspace before continuing.');
  }
}
