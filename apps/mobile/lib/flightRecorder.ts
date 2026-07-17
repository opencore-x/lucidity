/**
 * Phone-side flight recorder — a durable, per-message ledger of every Lucid turn keyed by
 * its uuidv7 `requestId` (Lucidity #314, step 1). The connection diag log (see
 * {@link ./roomClient}'s `RoomDiagEvent`) is a rolling ring of *connection* lifecycle events;
 * this is the layer above it: a real state machine per turn, so "which prompt delivered, which
 * failed, and how" is a direct lookup by `requestId` instead of eyeballing adjacent log lines.
 *
 * The ledger is the phone half of an incident bundle. The daemon owns a matching write-ahead
 * log (`apps/daemon/src/turnLog.ts`) keyed by the SAME `requestId` with a daemon-authored `seq`;
 * joining the two by `requestId` is what tells the three failure classes apart — a distinction
 * the phone alone can't make (see CLAUDE.md "Connection Diagnostics & Incidents"):
 *   - outbound-loss  — phone `sent`/`staleSend` but the daemon's turn log has no such id
 *   - inbound-loss   — daemon ran + finished (seq 1..N) but the phone settled `lost`/cut-off
 *   - session-reset  — delivered, but answered from a fresh memoryless session (`sessionReset`)
 * So this module records exactly the fields that survive the join: the outbound transport, the
 * phone's seq high-water (vs the daemon's `maxSeq`), and whether any frame ever streamed back.
 *
 * Design: the hot path is a synchronous fold into an in-memory Map; persistence is async and
 * best-effort. It keeps only the last ~50 turns (all of them, not just failures — the successful
 * baseline is what catches silent degradation like a session-reset). It survives a relaunch, which
 * on its own serves #143: a turn that was mid-flight when the app was killed is still on record.
 *
 * This file is pure (no React, no expo-file-system) so the state machine is unit-testable; the
 * disk-backed {@link FlightRecorderStore} lives in `./flightRecorderStore`.
 */

/** The lifecycle state of one turn. `queued`→`sent`→`streaming`→`done` is the happy path;
 *  `timeout`→`lost`→`recovered` is the drop/recovery arc; `cancelled`/`error` are the other
 *  terminals. A turn stuck at `lost` (grace elapsed) is an abandoned, cut-off reply. */
export type TurnState =
  | 'queued' // enqueued but the socket wasn't live — waiting in the outbox
  | 'sent' // written onto a live socket
  | 'streaming' // at least one frame (delta/tool/result) came back
  | 'done' // terminal: completed normally
  | 'timeout' // first-token deadline elapsed with no frame (degraded, may still recover)
  | 'lost' // gave up (timeout or a socket drop) but kept recoverable
  | 'recovered' // a real frame landed after `timeout`/`lost` — it wasn't dead after all
  | 'cancelled' // terminal: the user stopped it
  | 'error'; // terminal: the daemon returned an error

/** States past which a turn is finished for good — a late event must not reopen them. */
export const TURN_TERMINAL: ReadonlySet<TurnState> = new Set<TurnState>([
  'done',
  'cancelled',
  'error',
]);

/** Only prompt turns the user waits on are recorded; control-plane requests (repos, prs,
 *  getConfig, cancel, …) are noise in the ~50-turn window and never joined against a turn log. */
export const TRACKED_KINDS: ReadonlySet<string> = new Set<string>([
  'ask',
  'code',
  'briefing',
  'clone',
]);

/** One state transition, timestamped — the compact per-turn timeline (NOT every token). */
export interface TurnTransition {
  at: number;
  state: TurnState;
  detail?: string;
}

/** The durable record of one turn. Joined to the daemon's turn log by {@link requestId}. */
export interface TurnRecord {
  /** The prompt's uuidv7 — the join key against the daemon's `~/.lucidity/turns/<id>.jsonl`. */
  requestId: string;
  kind: string; // 'ask' | 'code' | 'briefing' | 'clone'
  startedAt: number;
  updatedAt: number;
  endedAt?: number;
  state: TurnState;
  /** How the first send left the phone. `outbox` + never-streamed is an outbound-loss signal. */
  transport?: 'socket' | 'outbox';
  /** The send was routed to the outbox because the socket only *looked* open (frozen). The
   *  strongest phone-side outbound-loss tell — the prompt very likely never reached the Mac. */
  staleSend?: boolean;
  /** The daemon answered from a fresh, memoryless session (`freshStart`) — session-reset. */
  sessionReset?: boolean;
  /** The client auto-resent the original request once (daemon was mid-reconnect). */
  retried?: boolean;
  /** A durable `pull` was issued to re-fetch this turn's tail from the daemon's log. */
  pulled?: boolean;
  /** The Claude session id sent as `resume` (the thread we asked to continue) and the one the
   *  reply actually came back on. A mismatch is a SESSION_SWAP — the daemon silently swapped
   *  threads (#139/#178). Both are needed for the detector; only set when a resume was sent. */
  resume?: string;
  sessionId?: string;
  /** How many stream frames came back (deltas + tool calls + results). 0 = nothing inbound. */
  frames: number;
  /** The phone's highest processed daemon `seq`. Compared to the daemon log's `maxSeq` at
   *  merge time: phone < daemon ⇒ inbound frames were dropped after the daemon wrote them. */
  seq: number;
  transitions: TurnTransition[];
}

/** Persistence seam — a disk-backed implementation lives in `./flightRecorderStore`. */
export interface FlightRecorderStore {
  load(): Promise<TurnRecord[] | null>;
  save(records: TurnRecord[]): Promise<void>;
}

const LEDGER_MAX_TURNS = 50;
const SAVE_DEBOUNCE_MS = 800;
const MAX_TRANSITIONS = 40; // per turn — a runaway recovery loop can't grow one record unbounded

export interface FlightRecorderOptions {
  store?: FlightRecorderStore;
  now?: () => number;
  maxTurns?: number;
  /** Debounced-save scheduler; overridable so a test can drive it synchronously. */
  scheduleSave?: (flush: () => void) => void;
}

/**
 * The in-memory ledger plus its debounced persistence. Every method is a synchronous fold —
 * the room client calls them from the same points it fires diag events. Unknown/untracked ids
 * are silently ignored, which is exactly the filter that keeps control-plane traffic out.
 */
export class FlightRecorder {
  private readonly turns = new Map<string, TurnRecord>();
  /** requestIds in insertion (time) order — the eviction queue for the ~50-turn cap. */
  private order: string[] = [];
  private readonly store?: FlightRecorderStore;
  private readonly now: () => number;
  private readonly maxTurns: number;
  private readonly scheduleSaveFn?: (flush: () => void) => void;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  /** Transient (never persisted) tracking of an outstanding `pull` per turn: the seq it asked
   *  from and the frame high-water when it began, so when the pull settles its outcome can be
   *  annotated with how many frames it actually brought back (#178). Cleared on resolution or
   *  eviction. */
  private readonly activePull = new Map<string, { sinceSeq: number; baseFrames: number }>();

  constructor(opts: FlightRecorderOptions = {}) {
    this.store = opts.store;
    this.now = opts.now ?? Date.now;
    this.maxTurns = opts.maxTurns ?? LEDGER_MAX_TURNS;
    this.scheduleSaveFn = opts.scheduleSave;
  }

  /** Whether this kind is recorded at all — the room client gates its `send` call on this. */
  isTracked(kind: string): boolean {
    return TRACKED_KINDS.has(kind);
  }

  /** Restore persisted turns on startup so the ledger survives a relaunch (serves #143). */
  async hydrate(): Promise<void> {
    if (!this.store) return;
    const saved = await this.store.load().catch(() => null);
    if (!saved) return;
    for (const r of saved) {
      if (!r || typeof r.requestId !== 'string' || this.turns.has(r.requestId)) continue;
      this.turns.set(r.requestId, r);
      this.order.push(r.requestId);
    }
    this.trim();
  }

  /** The ledger, oldest first — for the diagnostics panel and the incident bundle. */
  list(): readonly TurnRecord[] {
    return this.order.map((id) => this.turns.get(id)!).filter(Boolean);
  }

  get(requestId: string): TurnRecord | undefined {
    return this.turns.get(requestId);
  }

  // ── Transitions — one per point where the room client changes a turn's fate ──────────────

  /** A turn was enqueued. `transport` is how it left; `stale` marks a send routed to the
   *  outbox because the socket only looked open (a strong outbound-loss signal). `resume` is the
   *  Claude session id this turn asked to continue — half of the SESSION_SWAP check. */
  send(
    requestId: string,
    kind: string,
    transport: 'socket' | 'outbox',
    stale = false,
    resume?: string,
  ): void {
    if (!this.isTracked(kind)) return;
    const at = this.now();
    const existing = this.turns.get(requestId);
    if (existing) {
      // A resend/replay reusing the id — reflect the new outbound attempt, don't duplicate.
      existing.transport = transport;
      if (stale) existing.staleSend = true;
      this.push(existing, stale ? 'queued' : transport === 'socket' ? 'sent' : 'queued', at);
      this.markDirty();
      return;
    }
    const rec: TurnRecord = {
      requestId,
      kind,
      startedAt: at,
      updatedAt: at,
      state: transport === 'socket' && !stale ? 'sent' : 'queued',
      transport,
      frames: 0,
      seq: 0,
      transitions: [{ at, state: transport === 'socket' && !stale ? 'sent' : 'queued' }],
    };
    if (stale) rec.staleSend = true;
    if (resume) rec.resume = resume;
    this.turns.set(requestId, rec);
    this.order.push(requestId);
    this.trim();
    this.markDirty();
  }

  /** The outbox drained onto a freshly-opened socket — every queued turn is now on the wire. */
  flushQueued(): void {
    let changed = false;
    for (const rec of this.turns.values()) {
      if (rec.state === 'queued') {
        this.push(rec, 'sent', this.now());
        changed = true;
      }
    }
    if (changed) this.markDirty();
  }

  /** A stream frame came back (delta / tool call / code or clone result). First one ⇒ streaming. */
  frame(requestId: string, seq?: number): void {
    const rec = this.turns.get(requestId);
    if (!rec) return;
    rec.frames += 1;
    if (typeof seq === 'number' && seq > rec.seq) rec.seq = seq;
    rec.updatedAt = this.now();
    if (!TURN_TERMINAL.has(rec.state) && rec.state !== 'streaming') {
      this.push(rec, 'streaming', rec.updatedAt);
    }
    this.markDirty();
  }

  /** The first-token deadline elapsed with no frame. */
  timeout(requestId: string): void {
    this.degrade(requestId, 'timeout');
  }

  /** The turn was given up on (timeout or a socket drop) but kept recoverable. */
  lost(requestId: string, detail?: string): void {
    this.degrade(requestId, 'lost', detail);
  }

  /** A real frame proved the turn wasn't dead — clears the degraded state. */
  recovered(requestId: string): void {
    const rec = this.turns.get(requestId);
    if (!rec) return;
    if (rec.state === 'lost' || rec.state === 'timeout') this.push(rec, 'recovered', this.now());
    this.markDirty();
  }

  /** The recovery grace elapsed (or a pull came back unrecoverable) — the kept partial reply is
   *  now cut off. `reason` records WHY the give-up happened (e.g. 'pull unrecoverable' vs a silent
   *  grace elapse) and is folded into the pull's outcome when one was outstanding. */
  gaveUp(requestId: string, reason?: string): void {
    const rec = this.turns.get(requestId);
    if (!rec || TURN_TERMINAL.has(rec.state)) return;
    this.resolvePull(rec, reason ?? 'gave up');
    rec.endedAt = this.now();
    this.push(rec, rec.state === 'timeout' ? 'timeout' : 'lost', rec.endedAt, 'gave up');
    this.markDirty();
  }

  /** The daemon answered from a fresh, memoryless session — flag it; `done` follows. */
  sessionReset(requestId: string): void {
    const rec = this.turns.get(requestId);
    if (!rec) return;
    rec.sessionReset = true;
    this.annotate(rec, 'session-reset');
    this.markDirty();
  }

  /** The session id the reply actually came back on (from the `done` frame). Compared against the
   *  `resume` we sent to detect a silent SESSION_SWAP. Pure metadata — fires no transition. */
  session(requestId: string, sessionId?: string): void {
    if (!sessionId) return;
    const rec = this.turns.get(requestId);
    if (!rec || rec.sessionId === sessionId) return;
    rec.sessionId = sessionId;
    this.markDirty();
  }

  /** The client auto-resent the original request once (daemon mid-reconnect). */
  retry(requestId: string): void {
    const rec = this.turns.get(requestId);
    if (!rec) return;
    rec.retried = true;
    this.annotate(rec, 'retry');
    this.markDirty();
  }

  /** A durable `pull` was issued for this turn (re-fetch the tail from the daemon's log) asking
   *  for frames after `sinceSeq`. Records the ask and marks the frame high-water so the matching
   *  resolution ({@link done}/{@link error}/{@link gaveUp}/{@link pullDeferred}) can report how
   *  many frames it brought back — the decisive "did the pull return anything" signal (#178). */
  pull(requestId: string, sinceSeq?: number): void {
    const rec = this.turns.get(requestId);
    if (!rec) return;
    rec.pulled = true;
    this.activePull.set(requestId, { sinceSeq: sinceSeq ?? 0, baseFrames: rec.frames });
    this.annotate(rec, sinceSeq !== undefined ? `pull since=${sinceSeq}` : 'pull');
    this.markDirty();
  }

  /** An in-flight pull was deferred (daemon offline / mid-reconnect) and will be re-issued once
   *  the Mac is back. Records what it fetched before deferring, so a pull that keeps deferring is
   *  visible in the ledger instead of looking like it never ran. */
  pullDeferred(requestId: string, reason?: string): void {
    const rec = this.turns.get(requestId);
    if (!rec) return;
    this.resolvePull(rec, `deferred${reason ? ` (${reason})` : ''}`);
    this.markDirty();
  }

  done(requestId: string, seq?: number): void {
    this.terminate(requestId, 'done', undefined, seq);
  }

  cancelled(requestId: string, seq?: number): void {
    this.terminate(requestId, 'cancelled', undefined, seq);
  }

  error(requestId: string, detail?: string, seq?: number): void {
    this.terminate(requestId, 'error', detail, seq);
  }

  /** Cancel the debounce and persist now — called on background and on incident. */
  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.store || !this.dirty) return;
    this.dirty = false;
    await this.store.save(this.list().map(cloneRecord)).catch(() => {
      this.dirty = true; // a failed persist must not lose the pending state
    });
  }

  // ── internals ────────────────────────────────────────────────────────────────────────────

  private degrade(requestId: string, to: 'timeout' | 'lost', detail?: string): void {
    const rec = this.turns.get(requestId);
    if (!rec || TURN_TERMINAL.has(rec.state)) return;
    this.push(rec, to, this.now(), detail);
    this.markDirty();
  }

  private terminate(requestId: string, to: TurnState, detail?: string, seq?: number): void {
    const rec = this.turns.get(requestId);
    if (!rec || TURN_TERMINAL.has(rec.state)) return;
    // The terminal frame carries a seq too (the daemon stamps done/error/cancelled) — fold it
    // into the high-water so the ledger's seq matches what the phone actually processed, which
    // is what the incident merge compares against the turn log's maxSeq.
    if (typeof seq === 'number' && seq > rec.seq) rec.seq = seq;
    // If a pull was in flight, close it out first so its frame-count/outcome is recorded before
    // the terminal — a `done` after a pull that brought back 0 frames is the exact #178 tell.
    this.resolvePull(rec, to);
    rec.endedAt = this.now();
    this.push(rec, to, rec.endedAt, detail);
    this.markDirty();
  }

  /** Close out the outstanding pull for a turn (if any), annotating the seq it asked from, how
   *  many frames it brought back, and how it settled. Non-persisted bookkeeping — the annotation
   *  it writes is what survives. */
  private resolvePull(rec: TurnRecord, outcome: string): void {
    const p = this.activePull.get(rec.requestId);
    if (!p) return;
    this.activePull.delete(rec.requestId);
    const got = Math.max(0, rec.frames - p.baseFrames);
    this.annotate(rec, `pull since=${p.sinceSeq} got=${got} → ${outcome}`);
  }

  /** Move to `state`, stamp `updatedAt`, and append to the (capped) timeline. */
  private push(rec: TurnRecord, state: TurnState, at: number, detail?: string): void {
    rec.state = state;
    rec.updatedAt = at;
    rec.transitions.push({ at, state, ...(detail ? { detail } : {}) });
    this.capTransitions(rec);
  }

  /** Append a non-state annotation (session-reset/retry/pull) tagged with the current state. */
  private annotate(rec: TurnRecord, detail: string): void {
    const at = this.now();
    rec.updatedAt = at;
    rec.transitions.push({ at, state: rec.state, detail });
    this.capTransitions(rec);
  }

  private capTransitions(rec: TurnRecord): void {
    // Keep the first transition (the turn's origin) and drop from the middle so the recent
    // tail — where a failure actually shows — always survives a runaway recovery loop.
    if (rec.transitions.length > MAX_TRANSITIONS) {
      rec.transitions.splice(1, rec.transitions.length - MAX_TRANSITIONS);
    }
  }

  private trim(): void {
    while (this.order.length > this.maxTurns) {
      const evicted = this.order.shift();
      if (evicted !== undefined) {
        this.turns.delete(evicted);
        this.activePull.delete(evicted); // don't leak pull bookkeeping for an evicted turn
      }
    }
  }

  private markDirty(): void {
    this.dirty = true;
    if (!this.store) return;
    if (this.scheduleSaveFn) {
      this.scheduleSaveFn(() => void this.flush());
      return;
    }
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush();
    }, SAVE_DEBOUNCE_MS);
  }
}

function cloneRecord(r: TurnRecord): TurnRecord {
  return { ...r, transitions: r.transitions.map((t) => ({ ...t })) };
}
