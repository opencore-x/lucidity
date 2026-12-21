import type { CodeRequest, WorkerWorkspace, WorkspaceOrchestration } from '@lucidity/shared';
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
    if (!role) return this.store.get(started, repoId)
      ? { ...scope, mode: 'direct' }
      : { ...scope, mode: 'orchestrator', pending: true };
    if (role.mode !== 'worker') return { ...scope, mode: role.mode };
    const parent = this.store.get<Role>(roles, role.parent);
    // Clearing Main keeps its workspace ID but starts a different agent conversation.
    const available = role.parentWorkerId
      ? this.store.get<WorkerWorkspace>('workers', role.parentWorkerId)?.state === 'ready'
      : role.parentRevision === (this.store.get<{ revision: string }>('checkout-conversations', role.parent)?.revision ?? '0');
    if (parent?.mode !== 'orchestrator' || !available) return { ...scope, mode: 'direct' };
    return { ...scope, mode: 'worker', parentWorkerId: role.parentWorkerId };
  }

  select(scope: Scope, mode: 'direct' | 'orchestrator') {
    // The human-only mode command may promote a successor before its parent retires.
    if (this.view(scope).mode === 'worker' && mode !== 'orchestrator')
      throw new Error('A delegated worker can only be promoted to Orchestrator.');
    this.store.set(roles, key(scope), { mode });
  }

  forget(conversation: string) {
    this.store.delete(roles, conversation);
  }

  /** Called once for new receipts, before inserting the run, including offline queue deliveries. */
  admit(request: CodeRequest): boolean {
    const { workerId, repoId, agentMessage } = request;
    if ((!workerId && request.mode !== 'in-place') || request.scheduledTaskId || request.agentContinuationOf ||
        request.teamRequest || this.store.get('queue-markers', request.id)) return false;
    const id = key(request);
    const role = this.store.get<Role>(roles, id);
    if (role?.mode === 'worker') return false;
    if (workerId) {
      const worker = this.store.get<WorkerWorkspace>('workers', workerId);
      if (worker?.repoId !== repoId || worker.state !== 'ready') return false;
    }
    if (agentMessage) {
      const source = agentMessage.dispatch?.source;
      // Only a locally dispatched first handoff can establish a parent. A question to
      // an existing manual conversation must never adopt it or move its sidebar row.
      if (!workerId || role || request.senderKind !== 'agent' || source?.revision === undefined ||
          source.scope?.repoId !== repoId || source.conversationId !== key(source.scope) ||
          this.store.get<Role>(roles, source.conversationId)?.mode !== 'orchestrator' ||
          this.store.lastCommand(id)) return false;
      this.store.set(roles, id, { mode: 'worker', parent: source.conversationId,
        parentRevision: source.revision, parentWorkerId: source.scope.workerId });
      return true;
    }
    if (request.senderKind === 'agent') return false;
    const first = !this.store.get(started, repoId);
    if (first) this.store.set(started, repoId, true);
    if (!role) this.store.set(roles, id, { mode: first ? 'orchestrator' : 'direct' });
    return first;
  }
}
