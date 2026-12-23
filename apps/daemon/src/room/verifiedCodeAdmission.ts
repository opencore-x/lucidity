import { createHash, randomUUID } from 'node:crypto';
import { CodeRequestSchema, type CodeReadScope, type CodeSendReply, type CodeSendRoute, type FrozenCodeSend } from '@lucidity/shared';
import type { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import type { TurnLogStore } from '../turnLog.js';
import type { WorkAdmission } from '../updates/admission.js';
import type { DurableTurnQueue } from './turnQueue.js';

type Route = CodeSendRoute['kind'];
type DaemonIdentity = Omit<CodeReadScope, 'deviceId'>;
export type VerifiedCodeSession = {
  peer: CodeReadScope;
  compatible: boolean;
  codeWrite: boolean;
  expiresAt: number;
  worktrees: ReadonlyArray<{ repoId: string; workerId: string }>;
};

const allowed = new Set(['id', 'kind', 'repoId', 'workerId', 'mode', 'queue', 'stream', 'prompt',
  'senderKind', 'expectedConversationRevision', 'afterRequestId', 'imageOnly', 'images', 'files', 'videos']);
const digest = (body: string) => createHash('sha256').update(body).digest('hex');
const denied = { state: 'denied', reason: 'The current Code write authorization does not cover this operation.' } as const;
const review = { state: 'review', reason: 'The computer could not safely confirm this Code message. Review saved output.' } as const;

function sameDaemon(a: DaemonIdentity, b: DaemonIdentity) {
  return a.accountId === b.accountId && a.computerId === b.computerId && a.protocol === b.protocol;
}

/** One instance per daemon and durable queue. Transport verification and controller
 * assignment are trusted daemon inputs. No installed listener invokes this gate. */
export class VerifiedCodeAdmission {
  private holder?: { deviceId: string; daemon: DaemonIdentity };
  private generation = randomUUID();

  constructor(private readonly deps: {
    identity(): DaemonIdentity | undefined;
    session(route: Route, sessionId: string): VerifiedCodeSession | undefined;
    now?: () => number;
    admission: WorkAdmission;
    logs: TurnLogStore;
    workspaces: WorkspaceRegistry;
    queue: DurableTurnQueue;
  }) {}

  get fence(): string { return this.generation; }

  /** Called only by the daemon's controller arbiter. An older decision cannot replace a newer holder. */
  assignController(expectedFence: string, deviceId?: string): boolean {
    if (expectedFence !== this.generation) return false;
    const daemon = this.deps.identity();
    this.holder = daemon && deviceId ? { daemon: { ...daemon }, deviceId } : undefined;
    this.generation = randomUUID();
    return true;
  }

  private authorize(route: Route, sessionId: string, input: FrozenCodeSend, fence?: string) {
    const session = this.deps.session(route, sessionId), daemon = this.deps.identity();
    if (session?.compatible !== true || session.codeWrite !== true || !daemon || !Number.isFinite(session.expiresAt) ||
      session.expiresAt <= (this.deps.now ?? Date.now)() ||
      !sameDaemon(daemon, session.peer) || !sameDaemon(daemon, input.scope) ||
      session.peer.deviceId !== input.scope.deviceId ||
      !session.worktrees.some(worktree => worktree.repoId === input.repoId && worktree.workerId === input.workerId)) return false;
    return fence === undefined || (fence === this.generation && this.holder?.deviceId === session.peer.deviceId &&
      sameDaemon(this.holder.daemon, daemon));
  }

  private parse(input: FrozenCodeSend): ReturnType<typeof CodeRequestSchema.parse> | undefined {
    try {
      if (typeof input.body !== 'string' || input.body.length > 65_536) return;
      const raw = JSON.parse(input.body);
      const parsed = CodeRequestSchema.safeParse(raw);
      if (!parsed.success || Object.keys(raw).some(key => !allowed.has(key))) return;
      const code = parsed.data;
      // Keep Desktop's false flag and mobile's empty arrays in the wire digest.
      if (code.imageOnly || code.images?.length || code.files?.length || code.videos?.length) return;
      if (code.id === input.id && code.repoId === input.repoId && code.workerId === input.workerId &&
          code.mode !== 'in-place' && code.senderKind === 'human' && code.queue && code.stream &&
          !!input.revision && code.expectedConversationRevision === input.revision &&
          JSON.stringify(code) === input.body && digest(input.body) === input.digest) return code;
    } catch { /* Invalid or out-of-scope Code input. */ }
  }

  async receipt(route: Route, sessionId: string, input: FrozenCodeSend): Promise<CodeSendReply> {
    if (!this.authorize(route, sessionId, input) || !this.parse(input)) return denied;
    try {
      // Adopt any legacy log before allowing the workspace receipt to report absence.
      const state = this.deps.logs.read(input.id, Number.MAX_SAFE_INTEGER);
      const { delivery } = await this.deps.workspaces.command({ action: 'delivery-status',
        repoId: input.repoId, workerId: input.workerId, requestId: input.id });
      if (!this.authorize(route, sessionId, input)) return denied;
      if (!delivery || (state.exists && delivery.state === 'missing') ||
          this.deps.logs.runtime.terminal(input.id)?.code === 'interrupted_unknown') return review;
      return { state: 'receipt', value: delivery };
    } catch { return review; }
  }

  async send(route: Route, sessionId: string, input: FrozenCodeSend, fence: string): Promise<CodeSendReply> {
    const request = this.parse(input);
    if (!request || !fence || !this.authorize(route, sessionId, input, fence) || !this.deps.admission.accepting) return denied;
    try {
      const submitted = await this.deps.admission.run(async () => {
        const workspace = this.deps.workspaces.editorWorkspace({ repoId: input.repoId, workerId: input.workerId });
        // The final authority and revision checks are synchronous with SQLite admission.
        if (workspace.revision !== input.revision || !this.authorize(route, sessionId, input, fence))
          return false;
        this.deps.queue.enqueue(request);
        return true;
      });
      if (!submitted) return denied;
    } catch { return review; }
    return this.receipt(route, sessionId, input);
  }
}
