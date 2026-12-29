import { TurnReplay } from './turnReplay.js';
import { ComputerPresenceSchema, ControlDeviceProfileSchema, type ComputerPresence, type ControlDeviceProfile } from './computer.js';
import { HarnessRequestSchema, HarnessResponseSchema } from './schemas/harness.js';
import type { HarnessRequestInput, HarnessResponse } from './types.js';
import { WORKSPACE_IO_READ_ACTIONS } from './workspaceIO.js';
import { interactiveRoomRequest, type DeviceActivity } from './deviceInteraction.js';
import { ConnectionSupervisor } from './connectionSupervisor.js';

function requestContext(input: HarnessRequestInput): { operation: string; readOnly: boolean } {
  if (input.kind === 'attachment-read' || input.kind === 'attachment-peer') return { operation: 'attachment', readOnly: true };
  if (input.kind === 'attachment-session') return { operation: 'local attachment session', readOnly: true };
  if (input.kind === 'repos') return { operation: 'repository list', readOnly: true };
  if (input.kind === 'getConfig') return { operation: 'computer settings', readOnly: true };
  if (input.kind === 'provider-accounts' && input.command.action === 'list') return { operation: 'AI accounts', readOnly: true };
  if (input.kind === 'models') return { operation: 'provider model list', readOnly: true };
  if (input.kind === 'account-usage') return { operation: 'Account usage', readOnly: true };
  if (input.kind === 'mcp-status') return { operation: 'MCP status', readOnly: true };
  if (input.kind === 'workspace-io') {
    const action = input.command.operation.action;
    const labels: Record<string, string> = { info: 'workspace details', files: 'file list', read: 'file preview', search: 'file search',
      changes: 'Git changes', diff: 'file diff', terminalRead: 'terminal output', write: 'file save', commit: 'Git commit', push: 'Git push' };
    return { operation: labels[action] ?? action, readOnly: WORKSPACE_IO_READ_ACTIONS.has(action) };
  }
  if (input.kind === 'workspaces') {
    const action = input.command.action;
    const labels: Record<string, string> = { list: 'workspace list', history: 'conversation history', settings: 'workspace settings',
      'model-settings': 'model settings', 'message-source': 'original message', 'message-image': 'image preview', 'pasted-text': 'pasted text', 'save-model-settings': 'model settings change',
      create: 'worktree creation', archive: 'worktree archive', delete: 'worktree deletion', 'clear-history': 'history deletion' };
    return { operation: labels[action] ?? action.replaceAll('-', ' '),
      readOnly: ['list', 'settings', 'model-settings', 'message-source', 'message-image', 'pasted-text', 'delivery-status', 'conversation-search'].includes(action) || (action === 'history' && !input.command.open) };
  }
  return { operation: input.kind.replaceAll('-', ' '), readOnly: false };
}

/** Preserve the daemon's stable failure identity alongside its human message. */
export class RoomRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); this.name = 'RoomRequestError'; }
}

/** A missing response is not proof that a mutation failed. Keep its identity for diagnostics. */
export class RoomRequestTimeoutError extends Error {
  readonly requestId: string;
  readonly operation: string;
  readonly readOnly: boolean;
  constructor(input: HarnessRequestInput) {
    const { operation, readOnly } = requestContext(input);
    super(readOnly ? `Could not load ${operation} from your computer. Try again.`
      : `Your computer has not confirmed ${operation}. It may still finish; check the result before trying again.`);
    this.name = 'RoomRequestTimeoutError';
    this.requestId = input.id; this.operation = operation; this.readOnly = readOnly;
  }
}

/** Implemented by browser WebSocket, React Native, and Node ws. Credentials stay
 * in the caller's socket factory; they never enter a URL or an event. */
type SocketHandler<T> = { handle(event: T): void }['handle'];
export interface ClientSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: SocketHandler<unknown> | null;
  onmessage: SocketHandler<{ data: unknown }> | null;
  onclose: SocketHandler<{ code: number }> | null;
  onerror: SocketHandler<unknown> | null;
}
export type RoomFrame = Record<string, unknown>;
export type RoomClientEvent =
  | { type: 'connection'; connected: boolean; presence: ComputerPresence | null; reason?: string }
  | { type: 'frame'; frame: RoomFrame }
  | { type: 'history-required'; requestId: string };
interface Pending {
  resolve(value: HarnessResponse): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
  stopListening?: () => void;
}
export interface RoomClientOptions {
  url: string;
  deviceId: string;
  deviceProfile?: ControlDeviceProfile;
  explicitControl?: boolean;
  automaticControl?: boolean;
  release?: string;
  socket(url: string): ClientSocket;
  requestId(): string;
  retryMs?: number;
  requestTimeoutMs?: number;
}

/** A view onto the paired computer. Disconnects reject outstanding operations;
 * reconnection replays output only. The caller reloads workspace history on a
 * presence event, including after a computer identity change. */
export class RoomClient {
  private foreground = true;
  private lastInputAt = -Infinity;
  private activityAnnounced = false;

  activity(state: DeviceActivity): void {
    if (state !== 'input') this.foreground = state === 'foreground';
    if (!this.connected || !this.presence?.automaticControl) return;
    if (state === 'input') {
      if (Date.now() - this.lastInputAt < 1000) return;
      this.lastInputAt = Date.now();
    }
    try { this.socket!.send(JSON.stringify({ type: 'client_activity', state })); }
    catch { this.reconnect('Connection interrupted.'); }
  }
  presence: ComputerPresence | null = null;
  private socket?: ClientSocket;
  private stopped = true;
  private readonly supervisor = new ConnectionSupervisor(failures =>
    Math.min(15_000, (this.options.retryMs ?? 500) * 2 ** Math.min(failures, 5)));
  private heartbeat?: ReturnType<typeof setInterval>;
  private opening?: ReturnType<typeof setTimeout>;
  private receivedAt = 0;
  private computerId?: string;
  private readonly listeners = new Set<(event: RoomClientEvent) => void>();
  private readonly pending = new Map<string, Pending>();
  private readonly turns = new Map<string, TurnReplay<RoomFrame>>();

  constructor(private readonly options: RoomClientOptions) {}

  get connected(): boolean { return this.socket?.readyState === 1; }

  subscribe(listener: (event: RoomClientEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect(false);
  }

  /** An OS wake may arrive before the heartbeat interval has detected a retired link. */
  resume(): void {
    if (this.stopped || this.supervisor.dialing) return;
    const socket = this.socket;
    if (socket && this.connected && Date.now() - this.receivedAt <= 30_000) {
      this.supervisor.probeWake(() => socket.send('{"t":"ka"}'), () => this.replaceAfterWake());
      return;
    }
    this.replaceAfterWake();
  }

  private replaceAfterWake() {
    if (this.socket) this.disconnect('Connection interrupted.');
    this.supervisor.cancelRetry();
    this.connect(false);
  }

  takeControl(): void {
    if (this.connected && this.presence?.automaticControl) { this.activity('input'); return; }
    this.disconnect('Switching control. Check saved history before retrying an operation.');
    this.stopped = false;
    this.connect(true);
  }

  renameDevice(name: string): void {
    this.identifyDevice(ControlDeviceProfileSchema.parse({ ...this.options.deviceProfile, name }));
  }

  identifyDevice(value: ControlDeviceProfile): void {
    const profile = ControlDeviceProfileSchema.parse(value);
    this.options.deviceProfile = profile;
    try { if (this.connected && this.presence?.devices) this.socket!.send(JSON.stringify({ type: 'client_hello', ...profile })); }
    catch { /* The next handshake carries the saved name after a socket closes. */ }
  }

  close(): void {
    this.stopped = true;
    this.disconnect('Disconnected. An operation already sent may still finish on your computer.');
    this.turns.clear();
    this.computerId = undefined;
  }

  get supportsRetainedControl(): boolean {
    return this.supportsControlGuard('guardedCodeSend');
  }
  get supportsRetainedUpload(): boolean {
    return this.supportsControlGuard('guardedFileUpload');
  }
  private supportsControlGuard(capability: 'guardedCodeSend' | 'guardedFileUpload'): boolean {
    return !(this.options.automaticControl || this.presence?.automaticControl) ||
      (!!this.presence?.automaticControl && !!this.presence[capability]);
  }

  /** Use for streaming turns, pull, and cancel. A successful send is not a
   * durable receipt. Only the computer's accepted event confirms acceptance. */
  send(input: HarnessRequestInput, options?: { retainControl: true }): void {
    const request = HarnessRequestSchema.parse(input);
    if (!this.connected || !this.presence?.daemonConnected)
      throw new Error('Your computer is unavailable. Your request has not been sent.');
    const presence = this.presence;
    if (options?.retainControl) {
      const supported = request.kind === 'code' ? this.supportsRetainedControl
        : request.kind === 'file-upload' && this.supportsRetainedUpload;
      if (!supported || presence.readOnly !== false)
        throw new RoomRequestError('This device needs control to send the saved message.', 'interaction_changed');
      if (presence.automaticControl) {
        if (!presence.computer || !presence.deviceId || presence.controllerId !== presence.deviceId ||
            presence.controlRevision === undefined)
          throw new RoomRequestError('This device needs control to send the saved message.', 'interaction_changed');
        this.socket!.send(JSON.stringify({ type: 'client_command', computerId: presence.computer.id,
          revision: presence.controlRevision, claimAttention: false, request }));
        return;
      }
    }
    this.socket!.send(JSON.stringify(interactiveRoomRequest(request, presence)));
  }

  /** Buffered queries and controls return the correlated response. Nothing is
   * automatically retried. Aborting only stops waiting for the reply. */
  request(input: HarnessRequestInput, signal?: AbortSignal, options?: { retainControl: true }): Promise<HarnessResponse> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.pending.has(input.id)) return Promise.reject(new Error('Request is already pending.'));
    return new Promise((resolve, reject) => {
      const abort = () => this.finish(input.id, new Error('Stopped waiting for the computer’s reply.'));
      const timer = setTimeout(() => this.finish(input.id, new RoomRequestTimeoutError(input)),
        this.options.requestTimeoutMs ?? (input.kind === 'workspaces' && input.command.action === 'refresh-title' ? 90_000
        : input.kind === 'clone-repository' && !input.plan ? 600_000 : 30_000));
      this.pending.set(input.id, { resolve, reject, timer, stopListening: signal && (() => signal.removeEventListener('abort', abort)) });
      signal?.addEventListener('abort', abort, { once: true });
      try { this.send(input, options); }
      catch (error) { this.finish(input.id, error instanceof Error ? error : new Error(String(error))); }
    });
  }

  /** Install the cursor from durable history before following live output.
   * Repeated calls may advance it but cannot erase already received frames. */
  watchTurn(requestId: string, sinceSeq = 0, recover = true): void {
    if (!Number.isSafeInteger(sinceSeq) || sinceSeq < 0) throw new Error('Invalid output cursor.');
    let turn = this.turns.get(requestId);
    if (!turn) {
      if (this.turns.size >= 64) throw new Error('Too many watched turns.');
      turn = new TurnReplay(sinceSeq, {
        deliver: frame => this.emit({ type: 'frame', frame }),
        pull: cursor => this.pull(requestId, cursor),
        historyRequired: () => {
          this.unwatchTurn(requestId);
          this.emit({ type: 'history-required', requestId });
        },
      });
      this.turns.set(requestId, turn);
    } else turn.advance(sinceSeq);
    // New submissions must not pull before the computer accepts their request.
    if (recover) turn.recover();
  }

  unwatchTurn(requestId: string): void {
    this.turns.get(requestId)?.stop();
    this.turns.delete(requestId);
  }

  private emit(event: RoomClientEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private finish(id: string, result: HarnessResponse | Error): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.stopListening?.();
    this.pending.delete(id);
    if (result instanceof Error) pending.reject(result);
    else pending.resolve(result);
  }

  private disconnect(reason: string): void {
    this.supervisor.retire();
    clearTimeout(this.opening);
    clearInterval(this.heartbeat);
    const socket = this.socket;
    this.socket = undefined;
    // A close from an older connection must not clear a newer connection.
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.onerror = () => {};
      socket.close();
    }
    for (const id of this.pending.keys()) this.finish(id, new Error(reason));
    for (const turn of this.turns.values()) turn.pause();
    this.presence = null;
    this.emit({ type: 'connection', connected: false, presence: null, reason });
  }

  private connect(takeover: boolean): void {
    if (this.stopped) return;
    const url = new URL(this.options.url);
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) throw new Error('Invalid relay URL.');
    const epoch = this.supervisor.begin();
    if (epoch === undefined) return;
    url.protocol = url.protocol === 'http:' || url.protocol === 'ws:' ? 'ws:' : 'wss:';
    url.searchParams.set('role', 'phone'); // Existing relay name for any UI client.
    url.searchParams.set('device', this.options.deviceId);
    if (this.options.deviceProfile) {
      url.searchParams.set('deviceName', this.options.deviceProfile.name);
      url.searchParams.set('deviceKind', this.options.deviceProfile.kind);
    }
    url.searchParams.delete('localComputerId');
    if (this.options.deviceProfile?.localComputerId)
      url.searchParams.set('localComputerId', this.options.deviceProfile.localComputerId);
    url.searchParams.set('observe', '1');
    url.searchParams.set('features', 'expanded');
    if (this.options.explicitControl) url.searchParams.set('control', 'explicit');
    if (this.options.automaticControl) url.searchParams.set('control', 'automatic');
    url.searchParams.delete('takeover');
    if (takeover) url.searchParams.set('takeover', '1');
    if (this.options.release) url.searchParams.set('release', this.options.release);
    let socket: ClientSocket;
    try { socket = this.options.socket(url.toString()); }
    catch { this.reconnect('Could not connect to Lucidity.'); return; }
    this.socket = socket;
    this.activityAnnounced = false;
    this.lastInputAt = -Infinity;
    this.opening = setTimeout(() => {
      if (this.supervisor.current(epoch) && this.supervisor.dialing) this.reconnect('Connection timed out.');
    }, 15_000);
    socket.onopen = () => {
      if (this.socket !== socket || !this.supervisor.opened(epoch)) return;
      clearTimeout(this.opening);
      this.receivedAt = Date.now();
      this.heartbeat = setInterval(() => {
        if (this.socket !== socket || this.supervisor.wakePending) return;
        if (Date.now() - this.receivedAt > 30_000) this.reconnect('Connection interrupted.');
        else try { socket.send('{"t":"ka"}'); } catch { this.reconnect('Connection interrupted.'); }
      }, 10_000);
      this.emit({ type: 'connection', connected: true, presence: null });
    };
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      let frame: RoomFrame;
      try { frame = JSON.parse(String(data)); } catch { return; }
      if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return;
      this.receivedAt = Date.now();
      this.supervisor.inbound();
      this.receive(frame);
    };
    socket.onerror = () => {}; // close or the opening/heartbeat timeout handles recovery.
    socket.onclose = ({ code }) => {
      if (this.socket !== socket) return;
      if ([4401, 4403, 4410].includes(code)) {
        this.stopped = true;
        this.disconnect(code === 4401 ? 'Sign in to reconnect.' : 'Connection refused. Reconnect to try again.');
      } else this.reconnect(code === 4409 ? 'Another device took control.' : 'Connection interrupted.');
    };
  }

  private reconnect(reason: string): void {
    this.disconnect(reason);
    if (this.stopped) return;
    // Reconnect as an observer even after takeover. Never steal control on retry.
    this.supervisor.retryAfter(() => this.connect(false));
  }

  private receive(frame: RoomFrame): void {
    if (frame.type === 'presence') {
      const parsed = ComputerPresenceSchema.safeParse(frame);
      if (!parsed.success) return;
      const id = parsed.data.computer?.id;
      if (id && this.computerId && id !== this.computerId) {
        for (const id of this.turns.keys()) this.unwatchTurn(id);
        for (const pending of this.pending.keys()) this.finish(pending, new Error('The paired computer changed. Reload your workspace.'));
      }
      if (id) this.computerId = id;
      const wasOnline = this.presence?.daemonConnected;
      this.presence = parsed.data;
      if (!this.activityAnnounced && this.presence.automaticControl) {
        this.activityAnnounced = true;
        this.activity(this.foreground ? 'foreground' : 'background');
      }
      if (this.presence !== parsed.data) return;
      this.supervisor.ready();
      this.emit({ type: 'connection', connected: true, presence: this.presence });
      if (this.presence !== parsed.data) return;
      if (!this.presence.daemonConnected) for (const turn of this.turns.values()) turn.pause();
      else if (!wasOnline) for (const turn of this.turns.values()) turn.recover();
      return;
    }
    if (frame.t === 'kb') return;
    const id = typeof frame.requestId === 'string' ? frame.requestId : undefined;
    if (id && frame.type === 'error' && typeof frame.message === 'string') this.finish(id, new RoomRequestError(frame.message, typeof frame.code === 'string' ? frame.code : undefined));
    else if (id && this.pending.has(id)) {
      const parsed = HarnessResponseSchema.safeParse(frame);
      if (parsed.success) this.finish(id, parsed.data);
    }
    const turn = id ? this.turns.get(id) : undefined;
    const seq = frame.seq;
    if (turn && seq !== undefined) {
      if (typeof seq === 'number' && Number.isSafeInteger(seq) && seq > 0) turn.receive(seq, frame);
      return;
    }
    this.emit({ type: 'frame', frame });
  }

  private pull(requestId: string, sinceSeq: number): boolean {
    if (!this.connected || !this.presence?.daemonConnected) return false;
    try {
      this.send({ id: this.options.requestId(), kind: 'pull', targetId: requestId, sinceSeq });
      return true;
    } catch { return false; }
  }
}
