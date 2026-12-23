export type BootReason = 'initial' | 'history-seed' | 'precommit' | 'crash' | 'mobile-crash';
export type DaemonMilestone = 'entry' | 'storage-open' | 'room-started';
type Event = { stage: 'fork'; reason: BootReason } | { stage: DaemonMilestone; childMs: number } |
  { stage: 'spawn' | 'hello' } | { stage: 'stop-requested'; signal: string | null } |
  { stage: 'presence'; peer: 'sender' | 'observer' | 'mobile'; runtime: boolean } |
  { stage: 'exit'; code: number | null; signal: string | null; expected: boolean } |
  { stage: 'child-error'; code: string };
type Point = Event & { generation: number; ms: number };

/** Record only fixture stages and counters. Wire bodies and paths stay out of this trace. */
export class DaemonLifecycle {
  private points: Point[] = [];
  private omitted = 0;
  private expectedSignal: string | null | undefined;
  private failure?: Error;
  private start: number;
  generation = 0;

  constructor(private clock: () => number, private limit = 128) {
    this.start = clock();
  }

  boot(reason: BootReason) {
    this.expectedSignal = undefined;
    this.record({ stage: 'fork', reason }, ++this.generation);
    return this.generation;
  }

  record(event: Event, generation = this.generation) {
    if (event.stage === 'hello' && this.points.some(point => point.generation === generation && point.stage === 'hello')) return;
    if (event.stage === 'presence' && this.points.some(point => point.generation === generation &&
      point.stage === 'presence' && point.peer === event.peer && point.runtime === event.runtime)) return;
    if (this.points.length === this.limit) { this.omitted++; return; }
    this.points.push({ ...event, generation, ms: this.clock() - this.start });
  }

  stopRequested(signal: string | null) {
    this.expectedSignal = signal;
    this.record({ stage: 'stop-requested', signal });
  }

  exited(generation: number, code: number | null, signal: string | null) {
    const expected = generation === this.generation && signal === this.expectedSignal && (signal !== null || code === 0);
    this.record({ stage: 'exit', code, signal, expected }, generation);
    if (!expected) this.failure ??= new Error(`Fixture daemon generation ${generation} exited unexpectedly (${signal ?? code})`);
  }

  error(generation: number, code: string) {
    this.record({ stage: 'child-error', code }, generation);
    this.failure ??= new Error(`Fixture daemon generation ${generation} reported a process error (${code})`);
  }

  check() {
    if (this.failure) throw this.failure;
  }

  snapshot() {
    return { points: [...this.points], omitted: this.omitted };
  }
}
