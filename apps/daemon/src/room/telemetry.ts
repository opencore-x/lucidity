/**
 * Structured connection telemetry for the daemon's room client (#314, step 2). The daemon is
 * the richest vantage point on a phone↔Mac failure — it owns the turn log, sees DNS/socket
 * errors, and knows when its own heartbeat went unanswered — but until now that all went to
 * `console.error('[room] ...')` and was never correlated. This is the daemon's mirror of the
 * phone's diag ring: a small in-memory buffer of typed lifecycle events, requestId-tagged where
 * the event belongs to a turn, that becomes the "surrounding connection timeline" of an incident
 * bundle. Purely in-memory (the durable per-turn evidence already lives in the turn log); it just
 * makes the daemon's side of the story legible when the two ends are joined.
 */

export type RoomTelemetryKind =
  | 'connect' // dialing the room
  | 'open' // socket opened
  | 'close' // socket closed (with a code/reason when known)
  | 'reconnect' // scheduling a re-dial after a drop
  | 'error' // socket error
  | 'heartbeat-timeout' // our liveness watchdog terminated a half-open socket (#146)
  | 'request' // an inbound request began dispatch
  | 'dispatch-error' // a request threw during dispatch
  | 'incident'; // an incident bundle was written

export interface RoomTelemetryEvent {
  at: number; // epoch ms
  kind: RoomTelemetryKind;
  detail?: string;
  /** The turn this event belongs to, when it's request-scoped. */
  requestId?: string;
}

const DEFAULT_MAX = 300;

/** A bounded ring of connection-lifecycle events, oldest first. */
export class RoomTelemetry {
  private readonly events: RoomTelemetryEvent[] = [];
  private readonly max: number;
  private readonly now: () => number;

  constructor(opts: { max?: number; now?: () => number } = {}) {
    this.max = opts.max ?? DEFAULT_MAX;
    this.now = opts.now ?? Date.now;
  }

  record(kind: RoomTelemetryKind, detail?: string, requestId?: string): void {
    this.events.push({
      at: this.now(),
      kind,
      ...(detail ? { detail } : {}),
      ...(requestId ? { requestId } : {}),
    });
    if (this.events.length > this.max) this.events.shift();
  }

  /** The most recent `limit` events (oldest first) — the incident bundle's timeline. */
  recent(limit = 80): RoomTelemetryEvent[] {
    return this.events.slice(-limit).map((e) => ({ ...e }));
  }
}
