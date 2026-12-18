import { WebSocket } from 'ws';
import { UpdatePhoneStateSchema, updateControlUrl, type UpdatePhoneState, type DoctorRequest, DoctorRequestSchema } from '@lucidity/shared';

/** A separate capability-recovery connection to the paired computer's update supervisor.
 * It can report this immutable build ID, never choose a release or publish status. */
export class DesktopUpdates {
  state: UpdatePhoneState | null = null;
  signInRequired = false;
  private socket?: WebSocket;
  private closed = false;
  private attempts = 0;
  private receivedAt = 0;
  private retry?: ReturnType<typeof setTimeout>;
  private deadline?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  constructor(private readonly options: {
    apiUrl: string; credential: string; deviceId: string; releaseId: string; changed(): void; retryMs?: number;
  }) {}
  ensure(request: DoctorRequest): void {
    const parsed = DoctorRequestSchema.parse(request);
    if (!this.state?.connected || this.socket?.readyState !== WebSocket.OPEN) return;
    if (this.state.doctorAvailable !== true) throw new Error('Your computer’s update connection does not support automatic recovery yet. Your command is saved.');
    if (this.state.computerId !== parsed.computerId) throw new Error('The paired computer changed. Your command is saved.');
    this.socket.send(JSON.stringify(parsed));
  }
  start() { if (!this.closed && !this.socket) this.connect(); }
  close() { this.closed = true; this.detach(); }
  private detach() {
    clearTimeout(this.retry); clearTimeout(this.deadline); clearInterval(this.heartbeat);
    const socket = this.socket; this.socket = undefined; this.state = null; socket?.close();
  }
  private reconnect(terminal = false) {
    this.detach(); this.options.changed();
    if (!this.closed && !terminal) this.retry = setTimeout(() => this.connect(),
      this.options.retryMs ?? Math.min(60_000, 1000 * 2 ** Math.min(this.attempts++, 6)));
  }
  private connect() {
    if (this.closed) return;
    try {
      const socket = new WebSocket(updateControlUrl(this.options.apiUrl, 'phone', this.options.deviceId, true),
        { headers: { Authorization: `Bearer ${this.options.credential}` } });
      this.socket = socket;
      const current = () => this.socket === socket && !this.closed;
      this.deadline = setTimeout(() => { if (current()) this.reconnect(); }, 15_000);
      socket.on('open', () => {
        if (!current()) return;
        this.receivedAt = Date.now();
        socket.send(JSON.stringify({ type: 'update_client', protocol: 1, releaseId: this.options.releaseId }));
        this.heartbeat = setInterval(() => {
          if (!current()) return;
          if (Date.now() - this.receivedAt > 45_000) { this.reconnect(); return; }
          socket.send('{"t":"ka"}');
        }, 15_000);
      });
      socket.on('message', (data) => {
        if (!current() || data.toString().length > 128 * 1024) return;
        try {
          const frame = JSON.parse(data.toString());
          if (frame?.t === 'kb') { this.receivedAt = Date.now(); return; }
          const state = UpdatePhoneStateSchema.safeParse(frame);
          if (!state.success) return;
          const device = state.data.device;
          if (device && (device.deviceId !== this.options.deviceId || device.releaseId !== this.options.releaseId)) return;
          this.state = state.data; this.receivedAt = Date.now(); this.attempts = 0;
          clearTimeout(this.deadline); this.options.changed();
        } catch { /* Invalid frames cannot authorize this build. */ }
      });
      socket.on('close', (code) => {
        if (!current()) return;
        this.signInRequired = code === 4401 || code === 4403;
        this.reconnect(code === 4400 || this.signInRequired);
      });
      socket.on('error', () => { if (current()) this.reconnect(); });
    } catch { this.reconnect(); }
  }
}

export function desktopCompatibility(managed: boolean, release: string | undefined, computerId: string | undefined,
  protocol: number | undefined, state: UpdatePhoneState | null): { ready: boolean; phase?: 'checking' | 'updating' | 'blocked'; message?: string } {
  if (!managed) return { ready: true };
  if (!release) return { ready: false, phase: 'blocked', message: 'This development build has no published compatibility record. Use a supported Lucidity Build release.' };
  if (!state?.connected || !computerId || state.computerId !== computerId || !state.status || !state.device)
    return { ready: false, phase: 'checking', message: 'Checking compatibility with your paired computer…' };
  const device = state.device;
  if (device.releaseId !== release) return { ready: false, phase: 'checking', message: 'Checking this version of Lucidity Build…' };
  if (device.state === 'unknown_release') return { ready: false, phase: 'blocked', message: 'This version of Lucidity Build is not in the computer’s signed release catalog.' };
  if (device.state === 'update_app') return { ready: false, phase: 'blocked', message: 'Update Lucidity Build on this device to continue.' };
  if (device.state === 'update_computer' || ['waiting_for_work', 'restarting', 'verifying'].includes(state.status.phase))
    return { ready: false, phase: 'updating', message: 'Your paired computer is updating. Existing work stays on that computer.' };
  return device.state === 'ready' && device.protocol === protocol ? { ready: true }
    : { ready: false, phase: 'blocked', message: 'This version of Lucidity Build and your computer do not support the same protocol.' };
}
