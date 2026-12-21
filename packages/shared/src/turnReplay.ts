export const TURN_PULL_RETRY_MS = 5_000;
const MAX_BUFFERED = 256;
const MAX_PULLS = 3;

/** A live cursor advances only across contiguous frames or an installed durable snapshot. */
export class TurnReplay<T> {
  private buffered = new Map<number, T>();
  private timer?: ReturnType<typeof setTimeout>;
  private attempts = 0;
  private stopped = false;
  private cursor: number;

  constructor(initial: number, private readonly host: {
    deliver(frame: T): void;
    pull(sinceSeq: number): boolean;
    historyRequired(): void;
  }) {
    this.cursor = initial;
  }

  get seq() { return this.cursor; }
  get hasGap() { return this.buffered.size > 0; }

  receive(seq: number, frame: T): void {
    if (this.stopped || seq <= this.cursor || this.buffered.has(seq)) return;
    this.buffered.set(seq, frame);
    this.drain();
  }

  advance(sinceSeq: number): void {
    if (this.stopped || sinceSeq <= this.cursor) return;
    this.cursor = sinceSeq;
    for (const seq of this.buffered.keys()) if (seq <= sinceSeq) this.buffered.delete(seq);
    this.drain();
  }

  recover(): void {
    if (this.stopped || this.timer) return;
    if (this.attempts >= MAX_PULLS) {
      this.stop();
      this.host.historyRequired();
      return;
    }
    if (!this.host.pull(this.cursor) || this.stopped) return;
    this.attempts++;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.buffered.size) this.recover();
      else this.attempts = 0;
    }, TURN_PULL_RETRY_MS);
    this.timer.unref?.();
  }

  pause(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.attempts = 0;
  }

  stop(): void {
    this.stopped = true;
    this.pause();
    this.buffered.clear();
  }

  private drain(): void {
    while (this.buffered.has(this.cursor + 1)) {
      const frame = this.buffered.get(++this.cursor)!;
      this.buffered.delete(this.cursor);
      this.host.deliver(frame);
    }
    if (!this.buffered.size) this.pause();
    else if (this.buffered.size > MAX_BUFFERED) {
      this.stop();
      this.host.historyRequired();
    } else this.recover();
  }
}
