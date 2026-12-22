type Cancel = () => void;
type Schedule = (ms: number, callback: () => void) => Cancel;

const scheduleTimer: Schedule = (ms, callback) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

/** Owns dial generations and the one retry timer. Socket health and replay stay in the adapter. */
export class ConnectionSupervisor {
  private generation = 0;
  private phase: 'idle' | 'dialing' | 'open' = 'idle';
  private retry?: Cancel;
  private failures = 0;

  constructor(private readonly delay: (failures: number) => number, private readonly schedule = scheduleTimer) {}

  get epoch() { return this.generation; }
  get attempts() { return this.failures; }
  get dialing() { return this.phase === 'dialing'; }
  get waiting() { return !!this.retry; }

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

  retire() {
    this.cancelRetry();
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
