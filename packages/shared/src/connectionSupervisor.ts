type Cancel = () => void;
type Schedule = (ms: number, callback: () => void) => Cancel;

const scheduleTimer: Schedule = (ms, callback) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

/** Owns dial generations, the retry timer and the short wake proof deadline. */
export class ConnectionSupervisor {
  private generation = 0;
  private phase: 'idle' | 'dialing' | 'open' = 'idle';
  private retry?: Cancel;
  private wake?: Cancel;
  private failures = 0;

  constructor(private readonly delay: (failures: number) => number, private readonly schedule = scheduleTimer) {}

  get epoch() { return this.generation; }
  get attempts() { return this.failures; }
  get dialing() { return this.phase === 'dialing'; }
  get waiting() { return !!this.retry; }
  get wakePending() { return !!this.wake; }

  begin() {
    if (this.phase !== 'idle' || this.retry) return;
    this.phase = 'dialing';
    return ++this.generation;
  }

  current(epoch: number) { return epoch === this.generation && this.phase !== 'idle'; }

  opened(epoch: number) {
    if (!this.current(epoch) || !this.dialing) return false;
    this.phase = 'open';
    return true;
  }

  ready() { this.failures = 0; }

  /** A successful socket write is not evidence that the peer heard it. */
  probeWake(send: () => void, replace: () => void) {
    if (this.phase !== 'open' || this.wake) return;
    const failed = () => {
      if (this.wake !== cancel) return;
      this.inbound();
      replace();
    };
    const cancel = this.schedule(750, failed);
    this.wake = cancel;
    try { send(); } catch { failed(); }
  }

  inbound() {
    this.wake?.();
    this.wake = undefined;
  }

  retire() {
    this.cancelRetry();
    this.inbound();
    this.phase = 'idle';
  }

  retryAfter(connect: () => void) {
    if (this.phase !== 'idle' || this.retry) return;
    const delay = this.delay(this.failures++);
    const cancel = this.schedule(delay, () => {
      if (this.retry !== cancel) return;
      this.retry = undefined;
      connect();
    });
    this.retry = cancel;
    return delay;
  }

  cancelRetry() {
    this.retry?.();
    this.retry = undefined;
  }
}
