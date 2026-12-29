import type { CodeRequest, WorkerWorkspace, WorkspaceOrchestration, WorkspaceSnapshot } from '@lucidity/shared';
import { conversationKey, type RuntimeStore } from '../runtimeStore.js';

type Scope = { repoId: string; workerId?: string };
type Role = { mode: 'direct' | 'orchestrator' } |
  { mode: 'worker'; parent: string; parentRevision: string; parentWorkerId?: string };
const roles = 'code-orchestration';
const started = 'code-orchestration-started';
const key = (scope: Scope) => conversationKey({ kind: 'code', repoId: scope.repoId, workerId: scope.workerId, mode: 'in-place' });

export class CodeOrchestration {
  constructor(private store: RuntimeStore) {}

  view({ repoId, workerId }: Scope): WorkspaceOrchestration {
    const role = this.store.get<Role>(roles, key({ repoId, workerId }));
    const scope = { repoId, workerId };
    if (!role) return workerId || this.store.get(started, repoId)
      ? { ...scope, mode: 'direct' }
      : { ...scope, mode: 'orchestrator', pending: true };
    if (role.mode !== 'worker') return { ...scope, mode: role.mode };
    if (!this.parentAvailable(repoId, role.parent, role.parentRevision, role.parentWorkerId))
      return { ...scope, mode: 'direct' };
    return { ...scope, mode: 'worker', parentWorkerId: role.parentWorkerId };
  }

  private parentAvailable(repoId: string, conversation: string, revision: string, workerId?: string): boolean {
    if (this.store.get<Role>(roles, conversation)?.mode !== 'orchestrator') return false;
    if (workerId) {
      const parent = this.store.get<WorkerWorkspace>('workers', workerId);
      return parent?.repoId === repoId && parent.state === 'ready' && revision === '0';
    }
    // Clearing Main keeps its workspace ID but starts a different agent conversation.
    return revision === (this.store.get<{ revision: string }>('checkout-conversations', conversation)?.revision ?? '0');
  }

  ownsWorker(parent: Scope & { revision: string }, workerId: string): boolean {
    const parentKey = key(parent);
    const child = key({ repoId: parent.repoId, workerId });
    const role = this.store.get<Role>(roles, child);
    return child !== parentKey && role?.mode === 'worker' && role.parent === parentKey &&
      role.parentWorkerId === parent.workerId && role.parentRevision === parent.revision &&
      this.parentAvailable(parent.repoId, parentKey, parent.revision, parent.workerId);
  }

  currentParent(scope: Scope) {
    const role = this.store.get<Role>(roles, key(scope));
    if (role?.mode !== 'worker' ||
        !this.parentAvailable(scope.repoId, role.parent, role.parentRevision, role.parentWorkerId)) return;
    return { conversationId: role.parent, revision: role.parentRevision, workerId: role.parentWorkerId,
      title: this.parentTitle(role.parentWorkerId) };
  }

  private parentTitle(workerId?: string): string {
    return workerId ? this.store.get<WorkerWorkspace>('workers', workerId)?.title ?? workerId : 'Main checkout';
  }

  select(scope: Scope, mode: 'direct' | 'orchestrator') {
    // The human-only mode command may promote a successor before its parent retires.
    if (this.view(scope).mode === 'worker' && mode !== 'orchestrator')
      throw new Error('A delegated worker can only be promoted to Orchestrator.');
    this.store.set(roles, key(scope), { mode });
  }

  /**
   * Gives a worktree created from the sidebar its role before it exists, so it never shows as an
   * unattached Agent. Repeating the same creation is accepted; a different or later role is not.
   */
  assign(scope: { repoId: string; workerId: string }, exists: boolean, parent?: { workerId?: string; revision: string }): boolean {
    const id = key(scope);
    const saved = this.store.get<Role>(roles, id);
    const parentKey = parent && key({ repoId: scope.repoId, workerId: parent.workerId });
    if (saved) {
      const same = parent
        ? saved.mode === 'worker' && saved.parent === parentKey && saved.parentWorkerId === parent.workerId && saved.parentRevision === parent.revision
        : saved.mode === 'orchestrator';
      if (!same) throw new Error('This worktree already has a different role. Refresh before trying again.');
      return false;
    }
    if (exists) throw new Error('This worktree already exists. Refresh before trying again.');
    if (parent && (parent.workerId === scope.workerId ||
        !this.parentAvailable(scope.repoId, parentKey!, parent.revision, parent.workerId)))
      throw new Error('That Orchestrator changed or is no longer available. Refresh before adding a Worker.');
    this.store.set(roles, id, parent
      ? { mode: 'worker', parent: parentKey!, parentRevision: parent.revision, parentWorkerId: parent.workerId }
      : { mode: 'orchestrator' });
    return true;
  }

  forget(conversation: string) {
    this.store.delete(roles, conversation);
  }

  isParentHandoff(request: CodeRequest): boolean {
    const source = request.agentMessage?.dispatch?.source;
    const role = this.store.get<Role>(roles, key(request));
    return request.senderKind === 'agent' && !!request.workerId && role?.mode === 'worker' &&
      source?.scope?.repoId === request.repoId && source.conversationId === key(source.scope) &&
      source.conversationId === role.parent && source.revision === role.parentRevision &&
      this.parentAvailable(request.repoId, role.parent, role.parentRevision, role.parentWorkerId);
  }

  /** A worker leaves its parent only when that parent is still current and nothing is left between
   * them: no unfinished turn here, no reply on its way and no review of one waiting. */
  private transferBlocker(repoId: string, conversation: string, role: Extract<Role, { mode: 'worker' }>) {
    if (!this.parentAvailable(repoId, role.parent, role.parentRevision, role.parentWorkerId))
      return 'Its previous Orchestrator is unavailable. Ask the person to select the worktree role.';
    if (this.store.unfinished(conversation)) return "Wait for the Worker's current and queued turns to finish.";
    if (this.store.hasPendingAgentReview(conversation, role.parent, role.parentRevision))
      return 'Wait for its current Orchestrator to receive and review the previous reply.';
  }

  /** Called once for new receipts, before inserting the run, including offline queue deliveries. */
  admit(request: CodeRequest): boolean {
    const { workerId, repoId, agentMessage } = request;
    const id = key(request);
    const role = this.store.get<Role>(roles, id);
    if (agentMessage) {
      const source = agentMessage.dispatch?.source;
      if (this.isParentHandoff(request)) return false;
      const currentOrchestrator = workerId && request.senderKind === 'agent' && source?.revision !== undefined &&
        source.scope?.repoId === repoId && source.conversationId !== id && source.conversationId === key(source.scope) &&
        this.parentAvailable(repoId, source.conversationId, source.revision, source.scope.workerId);
      const worker = workerId ? this.store.get<WorkerWorkspace & Pick<WorkspaceSnapshot, 'legacyMessages'>>('workers', workerId) : undefined;
      const ready = worker?.repoId === repoId && worker.state === 'ready';
      if (role?.mode === 'worker') {
        const parent = this.parentTitle(role.parentWorkerId);
        if (!currentOrchestrator || !ready || !agentMessage.assign || !agentMessage.dispatch?.takeover)
          throw new Error(`This Worker belongs to ${parent}. Ask that Orchestrator to send the work. To transfer an idle Worker, use assign: true from a person-started turn in a current Orchestrator in this repository, without steering. Nothing was queued.`);
        const blocker = this.transferBlocker(repoId, id, role);
        if (blocker) throw new Error(`Could not transfer the Worker from ${parent}. ${blocker} Nothing was queued.`);
      } else {
        // A first local handoff can adopt a fresh worktree. Ordinary messages to
        // existing independent conversations still leave their role alone.
        const fresh = ready && !role && !worker.resume && !worker.legacyMessages?.length && !this.store.lastCommand(id);
        if (!currentOrchestrator || !fresh) {
          if (agentMessage.assign)
            throw new Error('Only a current Orchestrator in this repository can assign a fresh or transferable Worker. Nothing was queued.');
          return false;
        }
      }
      this.store.set(roles, id, { mode: 'worker', parent: source.conversationId,
        parentRevision: source.revision, parentWorkerId: source.scope?.workerId });
      return true;
    }
    if (request.mode !== 'in-place' || request.scheduledTaskId || request.agentContinuationOf ||
        request.teamRequest || this.store.get('queue-markers', request.id)) return false;
    if (workerId || request.senderKind === 'agent' || this.store.get(started, repoId)) return false;
    this.store.set(started, repoId, true);
    if (role) return false;
    this.store.set(roles, id, { mode: 'orchestrator' });
    return true;
  }
}
