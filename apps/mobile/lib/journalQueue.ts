import type { JournalSource } from '@lucidity/shared';

/**
 * The outbox for journal captures.
 *
 * A capture is written here the instant it's transcribed, before any network is
 * attempted, and only leaves once the server has acknowledged it. That ordering is the
 * whole point: the moment people most want to journal is the moment they're least likely
 * to have signal — driving, a tunnel, a lift, a plane. A twenty-minute drive with no bars
 * has to produce a complete day.
 *
 * Every segment carries a client-minted uuidv7 and the server's append is idempotent on
 * it, so a retry whose first response was lost lands on the same row instead of
 * duplicating a paragraph of someone's afternoon. That makes retrying always safe, which
 * is what lets this queue be as stubborn as it is.
 */

export interface PendingSegment {
  /** Client-minted uuidv7. The server's idempotency key — never regenerate it on retry. */
  id: string;
  localDate: string;
  timeZone?: string;
  /** ISO-8601. */
  capturedAt: string;
  transcript: string;
  durationMs?: number;
  source: JournalSource;
  engine?: string;
  attempts: number;
}

/** Persistence seam — a disk-backed implementation lives in `./journalQueueStore`. */
export interface JournalQueueStore {
  load(): Promise<PendingSegment[] | null>;
  save(pending: PendingSegment[]): Promise<void>;
}

/**
 * What to do with a capture after an upload attempt.
 *
 * `drop` is reserved for a server saying this will *never* be accepted (a malformed
 * payload, an id already owned by someone else). Everything else is `retry`, including
 * outcomes that look fatal — an expired token and a 502 are both temporary from here, and
 * guessing otherwise throws away someone's day.
 */
export type UploadOutcome = 'ok' | 'retry' | 'drop';

/**
 * Map an HTTP status onto that decision. Only 4xx statuses that describe the *payload*
 * are permanent; 401/408/429 are all recoverable, and anything 5xx is the server's
 * problem, not the capture's.
 */
export function classifyUploadStatus(status: number): UploadOutcome {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 400 || status === 404 || status === 409 || status === 413 || status === 422) {
    return 'drop';
  }
  return 'retry';
}

// A month of heavy journalling offline is still only a few hundred captures; this is the
// backstop against a queue that can never drain, not a normal-operation limit.
const MAX_PENDING = 500;

// After this many failures a capture stops blocking the queue head and rotates to the
// back. It is never discarded for failing — an outage lasting days must not cost anyone
// their journal — but one poisoned item must not hold up everything behind it either.
const MAX_ATTEMPTS_BEFORE_ROTATE = 8;

export interface JournalQueueOptions {
  store?: JournalQueueStore;
  upload: (segment: PendingSegment) => Promise<UploadOutcome>;
  maxPending?: number;
  maxAttemptsBeforeRotate?: number;
}

export class JournalQueue {
  private pending: PendingSegment[] = [];
  private readonly store?: JournalQueueStore;
  private readonly upload: (segment: PendingSegment) => Promise<UploadOutcome>;
  private readonly maxPending: number;
  private readonly maxAttemptsBeforeRotate: number;
  private flushing = false;

  constructor(opts: JournalQueueOptions) {
    this.store = opts.store;
    this.upload = opts.upload;
    this.maxPending = opts.maxPending ?? MAX_PENDING;
    this.maxAttemptsBeforeRotate =
      opts.maxAttemptsBeforeRotate ?? MAX_ATTEMPTS_BEFORE_ROTATE;
  }

  /** Restore captures that never made it off the device before the app was killed. */
  async hydrate(): Promise<void> {
    if (!this.store) return;
    const saved = await this.store.load().catch(() => null);
    if (!saved) return;
    for (const s of saved) {
      if (!s || typeof s.id !== 'string' || typeof s.transcript !== 'string') continue;
      if (this.pending.some((p) => p.id === s.id)) continue;
      this.pending.push({ ...s, attempts: s.attempts ?? 0 });
    }
    this.trim();
  }

  list(): readonly PendingSegment[] {
    return this.pending;
  }

  get size(): number {
    return this.pending.length;
  }

  /**
   * Take a capture. Persists before returning so a crash between speaking and uploading
   * still leaves the words on disk.
   */
  async enqueue(segment: Omit<PendingSegment, 'attempts'>): Promise<void> {
    // Enqueueing the same id twice is a double-tap, not two thoughts.
    if (this.pending.some((p) => p.id === segment.id)) return;
    this.pending.push({ ...segment, attempts: 0 });
    this.trim();
    await this.persist();
  }

  /**
   * Try to drain, oldest first.
   *
   * A `retry` stops the pass rather than grinding through the rest: it almost always
   * means there's no network, and fifty doomed requests cost battery to learn what the
   * first one already said. Order is preserved, which matters — a day should reach the
   * server in the order it was lived.
   */
  async flush(): Promise<{ uploaded: number; dropped: number; remaining: number }> {
    if (this.flushing) return { uploaded: 0, dropped: 0, remaining: this.pending.length };
    this.flushing = true;

    let uploaded = 0;
    let dropped = 0;

    try {
      while (this.pending.length > 0) {
        const next = this.pending[0]!;
        let outcome: UploadOutcome;
        try {
          outcome = await this.upload(next);
        } catch {
          // A thrown request is a dead network, not a bad capture.
          outcome = 'retry';
        }

        if (outcome === 'ok') {
          this.pending.shift();
          uploaded++;
          continue;
        }

        if (outcome === 'drop') {
          this.pending.shift();
          dropped++;
          continue;
        }

        next.attempts++;
        if (next.attempts >= this.maxAttemptsBeforeRotate && this.pending.length > 1) {
          this.pending.push(this.pending.shift()!);
        }
        break;
      }
    } finally {
      this.flushing = false;
      await this.persist();
    }

    return { uploaded, dropped, remaining: this.pending.length };
  }

  private trim(): void {
    // Oldest goes first if it ever comes to this — a capture that has been undeliverable
    // for hundreds of entries is the least likely to still matter.
    while (this.pending.length > this.maxPending) this.pending.shift();
  }

  private async persist(): Promise<void> {
    if (!this.store) return;
    await this.store.save(this.pending).catch(() => {
      // Best-effort: a failed write must not take the in-memory queue down with it.
    });
  }
}
