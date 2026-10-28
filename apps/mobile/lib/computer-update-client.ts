import { UpdatePhoneStateSchema, UpdateClientHelloSchema, updateControlUrl,
  type UpdatePhoneState, type DaemonUpdateStatus } from '@lucidity/shared';

export type ComputerUpdateSnapshot = {
  connection: 'connecting' | 'online' | 'offline';
  remote: UpdatePhoneState | null;
  lastStatus: DaemonUpdateStatus | null;
};
export const EMPTY_UPDATE_SNAPSHOT: ComputerUpdateSnapshot = { connection: 'offline', remote: null, lastStatus: null };
type Socket = Pick<WebSocket, 'onopen' | 'onmessage' | 'onclose' | 'onerror' | 'send' | 'close'>;

/** No AI commands or replay queue. Its lifetime belongs to one signed-in account. */
export class ComputerUpdateClient {
  private socket?: Socket;
  private generation = 0;
  private foreground = false;
  private closed = false;
  private retry?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private deadline?: ReturnType<typeof setTimeout>;
  private attempts = 0;
  private receivedAt = 0;
  private snapshot = EMPTY_UPDATE_SNAPSHOT;
  constructor(private options: {
    apiUrl: string; deviceId: string; releaseId: string | null;
    getToken: () => Promise<string | null>;
    onState: (state: ComputerUpdateSnapshot) => void;
    socketFactory?: (url: string, token: string) => Socket;
    retryMs?: number;
  }) {}

  private emit(connection: ComputerUpdateSnapshot['connection'], remote = this.snapshot.remote) {
    this.snapshot = { connection, remote, lastStatus: remote?.status ?? this.snapshot.lastStatus };
    this.options.onState(this.snapshot);
  }
  private detach() {
    this.generation++;
    clearTimeout(this.retry); clearTimeout(this.deadline); clearInterval(this.heartbeat);
    const socket = this.socket; this.socket = undefined;
    socket?.close();
  }
  setForeground(active: boolean) {
    if (this.closed || this.foreground === active) return;
    this.foreground = active; this.detach();
    if (active) void this.connect(); else this.emit('offline');
  }
  close() { this.closed = true; this.foreground = false; this.detach(); }

  private reconnect() {
    this.detach(); this.emit('offline');
    if (!this.closed && this.foreground)
      this.retry = setTimeout(() => void this.connect(), this.options.retryMs ?? Math.min(60_000, 1000 * 2 ** Math.min(this.attempts++, 6)));
  }
  private async connect() {
    if (this.closed || !this.foreground) return;
    const generation = ++this.generation;
    this.emit('connecting');
    // Includes token lookup: a late response after sign-out cannot open a socket.
    this.deadline = setTimeout(() => this.reconnect(), 15_000);
    try {
      const token = await this.options.getToken();
      if (generation !== this.generation || this.closed || !this.foreground) return;
      if (!token) throw new Error('Sign-in unavailable');
      const url = updateControlUrl(this.options.apiUrl, 'phone', this.options.deviceId);
      const factory = this.options.socketFactory ?? ((address, value) =>
        new (WebSocket as unknown as new (url: string, protocols: undefined, options: { headers: Record<string, string> }) => Socket)
          (address, undefined, { headers: { Authorization: `Bearer ${value}` } }));
      const socket = factory(url, token); this.socket = socket;
      const current = () => this.socket === socket && generation === this.generation && !this.closed;
      socket.onopen = () => {
        if (!current()) return;
        this.receivedAt = Date.now();
        if (this.options.releaseId) {
          try {
            const hello = UpdateClientHelloSchema.parse({ type: 'update_client', protocol: 1, releaseId: this.options.releaseId });
            socket.send(JSON.stringify(hello));
          } catch { this.reconnect(); return; }
        }
        this.heartbeat = setInterval(() => {
          if (!current()) return;
          if (Date.now() - this.receivedAt > 45_000) { this.reconnect(); return; }
          try { socket.send('{"t":"ka"}'); } catch { this.reconnect(); }
        }, 15_000);
      };
      socket.onmessage = (event) => {
        if (!current() || typeof event.data !== 'string' || event.data.length > 128 * 1024) return;
        try {
          const frame = JSON.parse(event.data);
          if (frame?.t === 'kb') { this.receivedAt = Date.now(); return; }
          const state = UpdatePhoneStateSchema.safeParse(frame);
          if (!state.success) return;
          if (state.data.device && (state.data.device.deviceId !== this.options.deviceId || state.data.device.releaseId !== this.options.releaseId)) return;
          clearTimeout(this.deadline); this.receivedAt = Date.now(); this.attempts = 0;
          this.emit('online', state.data);
        } catch { /* Unsupported frames never alter trusted update state. */ }
      };
      socket.onclose = () => { if (current()) this.reconnect(); };
      socket.onerror = () => { if (current()) this.reconnect(); };
    } catch { if (generation === this.generation) this.reconnect(); }
  }
}
