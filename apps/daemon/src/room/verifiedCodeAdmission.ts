import { createHash, randomUUID } from 'node:crypto';
import { CodeRequestSchema, DIRECT_SEND_LIMIT, type ChatAttachment, type CodeReadScope, type CodeRequest, type FileUploadMetadata, type HarnessImage, type CodeSendReply, type CodeSendMessage, type CodeSendRoute } from '@lucidity/shared';
import type { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import type { TurnLogStore } from '../turnLog.js';
import type { WorkAdmission } from '../updates/admission.js';
import type { DurableTurnQueue } from './turnQueue.js';
import { sameCodeDaemon, verifyCodeWriteSession, type CodeWriteAuthority } from './codeWriteSessions.js';

type Route = CodeSendRoute['kind'];
type DaemonIdentity = Omit<CodeReadScope, 'deviceId'> & { runtimeVersion: string };

const allowed = new Set(['id', 'kind', 'repoId', 'workerId', 'mode', 'queue', 'stream', 'prompt',
  'senderKind', 'expectedConversationRevision', 'afterRequestId', 'imageOnly', 'images', 'files', 'videos',
  'replyTo', 'fastMode', 'provider', 'handoff', 'uploadedImages', 'uploadedFiles', 'expectedBranch']);
const digest = (body: string) => createHash('sha256').update(body).digest('hex');
const denied = { state: 'denied', reason: 'The current Code write authorization does not cover this operation.' } as const;
const review = { state: 'review', reason: 'The computer could not safely confirm this Code message. Review saved output.' } as const;

/** Uploads a message names, read and bound to it before it is accepted, as the relay path does. */
export type CodeUploads = (request: CodeRequest) => Promise<{
  images?: HarnessImage[]; files?: FileUploadMetadata[]; attachments?: ChatAttachment[]; release(): Promise<void>;
} | undefined>;

/** One instance per daemon and durable queue. Transport verification and controller
 * assignment are trusted daemon inputs. No installed listener invokes this gate. */
export class VerifiedCodeAdmission {
  private holder?: { deviceId: string; daemon: DaemonIdentity };
  private generation = randomUUID();

  constructor(private readonly deps: {
    identity(): DaemonIdentity | undefined;
    authority?: CodeWriteAuthority;
    now?: () => number;
    admission: WorkAdmission;
    logs: TurnLogStore;
    workspaces: WorkspaceRegistry;
    queue: DurableTurnQueue;
    uploads?: CodeUploads;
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

  private authorize(route: Route, sessionId: string, input: CodeSendMessage, fence: string) {
    const { holder } = this, daemon = this.deps.identity();
    return fence === this.generation && !!holder && !!daemon &&
      sameCodeDaemon(holder.daemon, daemon) && holder.daemon.runtimeVersion === daemon.runtimeVersion &&
      verifyCodeWriteSession(this.deps.authority, route, sessionId, {
        peer: { accountId: daemon.accountId, computerId: daemon.computerId, protocol: daemon.protocol, deviceId: holder.deviceId },
        runtimeVersion: daemon.runtimeVersion, generation: fence,
      }, input, (this.deps.now ?? Date.now)()) && fence === this.generation;
  }

  /** Bind delivery to one authenticated channel and the controller at dispatch.
   * The transport must discard this adapter when the channel closes. */
  route(kind: Route, sessionId: string) {
    const fence = this.fence;
    return {
      kind,
      receipt: (input: CodeSendMessage) => this.readReceipt(kind, sessionId, input, fence),
      send: (input: CodeSendMessage) => this.send(kind, sessionId, input, fence),
    };
  }

  private parse(input: CodeSendMessage): ReturnType<typeof CodeRequestSchema.parse> | undefined {
    try {
      if (typeof input.body !== 'string' || input.body.length > DIRECT_SEND_LIMIT) return;
      const raw = JSON.parse(input.body);
      const parsed = CodeRequestSchema.safeParse(raw);
      if (!parsed.success || Object.keys(raw).some(key => !allowed.has(key))) return;
      const code = parsed.data;
      // Keep Desktop's false flag and mobile's empty arrays in the wire digest. Videos stay on the relay.
      if (code.videos?.length || (code.imageOnly && !code.images?.length && !code.uploadedImages?.length)) return;
      if (code.id === input.id && code.repoId === input.repoId && code.workerId === input.workerId &&
          (code.mode === 'in-place') !== !!input.workerId && code.senderKind === 'human' && code.queue && code.stream &&
          !!input.revision && code.expectedConversationRevision === input.revision &&
          JSON.stringify(code) === input.body && digest(input.body) === input.digest) return code;
    } catch { /* Invalid or out-of-scope Code input. */ }
  }

  async receipt(route: Route, sessionId: string, input: CodeSendMessage): Promise<CodeSendReply> {
    return this.readReceipt(route, sessionId, input, this.fence);
  }

  private async readReceipt(route: Route, sessionId: string, input: CodeSendMessage, fence: string): Promise<CodeSendReply> {
    if (!this.authorize(route, sessionId, input, fence) || !this.parse(input)) return denied;
    try {
      // Adopt any legacy log before allowing the workspace receipt to report absence.
      const state = this.deps.logs.read(input.id, Number.MAX_SAFE_INTEGER);
      const { delivery } = await this.deps.workspaces.command({ action: 'delivery-status',
        repoId: input.repoId, workerId: input.workerId, ...(input.workerId ? {} : { checkout: true }), requestId: input.id });
      if (!this.authorize(route, sessionId, input, fence)) return denied;
      if (!delivery || (state.exists && delivery.state === 'missing') ||
          this.deps.logs.runtime.terminal(input.id)?.code === 'interrupted_unknown') return review;
      return { state: 'receipt', value: delivery };
    } catch { return review; }
  }

  async send(route: Route, sessionId: string, input: CodeSendMessage, fence: string): Promise<CodeSendReply> {
    const request = this.parse(input);
    if (!request || !fence || !this.authorize(route, sessionId, input, fence) || !this.deps.admission.accepting) return denied;
    let uploads: Awaited<ReturnType<CodeUploads>>;
    if (request.uploadedImages?.length || request.uploadedFiles?.length) {
      // Nothing is saved yet, so an upload that cannot be read is left for the relay to report.
      try { uploads = await this.deps.uploads?.(request); }
      catch { return { state: 'unavailable' }; }
      if (!uploads && !this.deps.logs.runtime.command(request.id)) return { state: 'unavailable' };
    }
    let saved = false, moved = false;
    try {
      const submitted = await this.deps.admission.run(async () => {
        const workspace = this.deps.workspaces.editorWorkspace({ repoId: input.repoId, workerId: input.workerId,
          checkout: !input.workerId });
        // The final authority and revision checks are synchronous with SQLite admission.
        if (!this.authorize(route, sessionId, input, fence)) return false;
        // Main was cleared or started again since this was written. Its receipt says so.
        if (workspace.revision !== input.revision) { moved = !input.workerId; return false; }
        this.deps.queue.enqueue(request, uploads?.images, uploads?.files, uploads?.attachments);
        return saved = true;
      });
      if (!submitted && !moved) return denied;
    } catch { return review; }
    finally { if (!saved) await uploads?.release().catch(() => {}); }
    const reply = await this.readReceipt(route, sessionId, input, fence);
    // A controller transfer may happen after commit. Do not expose a receipt to
    // retired authority or suggest that the request was definitively rejected.
    return reply.state === 'denied' ? review : reply;
  }
}
