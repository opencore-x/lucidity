/**
 * A small saved record of this computer's connection to Lucidity, written as things happen.
 * `summarizeConnection` turns it into outages and says why each one happened, or that it
 * cannot tell. It is pure, so anything else that reports connection health can use it.
 */
import { CONNECTION_HISTORY_DAYS, CONNECTION_HOUR_MS, type AutomationRunData, type ConnectionHealth } from '@lucidity/shared';
import type { RuntimeStore } from './runtimeStore.js';

export type ConnectionEvent = { at: number } & (
  | { kind: 'start' | 'stop' | 'up' }
  | { kind: 'down'; code?: number }
  /** The computer was asleep, or a daemon that never said goodbye was not running, since `from`. */
  | { kind: 'sleep' | 'gap'; from: number }
);

const BUCKET = 'connection-events';
const ALIVE = 'connection-alive';
export const MAX_EVENTS = 4000;
export const MAX_AGE_MS = 35 * 24 * 60 * 60_000;
const BEAT_MS = 30_000;
/** A beat this late means the process was not running in between. */
const SLEEP_MS = 120_000;
type Store = Pick<RuntimeStore, 'get' | 'set' | 'delete' | 'list' | 'transaction'>;

export class ConnectionHistory {
  private timer?: ReturnType<typeof setInterval>;
  private connected = false;
  private lastBeat?: number;
  private lastConnectedSample = 0;
  private sequence = 0;
  constructor(
    private readonly store: Store,
    private readonly now: () => number = Date.now,
  ) {}

  start(): void {
    const alive = this.store.get<{ at: number; stopped?: boolean }>(ALIVE, 'daemon');
    if (alive && !alive.stopped) this.append({ kind: 'gap', from: alive.at, at: this.now() });
    this.append({ kind: 'start', at: this.now() });
    this.prune();
    this.beat();
    this.timer = setInterval(() => this.beat(), BEAT_MS);
    this.timer.unref();
  }

  beat(): void {
    const at = this.now();
    if (this.lastBeat && at - this.lastBeat > SLEEP_MS) this.append({ kind: 'sleep', from: this.lastBeat, at });
    this.lastBeat = at;
    this.save(() => this.store.set(ALIVE, 'daemon', { at }));
  }

  up(): void {
    if (this.connected) return;
    this.connected = true;
    this.sampleConnected(this.now());
  }

  relayObserved(): void {
    const at = this.now();
    if (this.connected && at - this.lastConnectedSample >= CONNECTION_HOUR_MS) this.sampleConnected(at);
  }

  /** Failed redials are not new outages, so only losing a working connection is recorded. */
  down(code?: number): void {
    if (!this.connected) return;
    this.connected = false;
    this.append({ kind: 'down', at: this.now(), ...(code ? { code } : {}) });
  }

  stop(): void {
    clearInterval(this.timer);
    const at = this.now();
    this.connected = false;
    this.append({ kind: 'stop', at });
    this.save(() => this.store.set(ALIVE, 'daemon', { at, stopped: true }));
  }

  events(): ConnectionEvent[] {
    return this.store.list<{ id: string; event: ConnectionEvent }>(BUCKET)
      .map((row) => row.event)
      .sort((a, b) => a.at - b.at);
  }

  health(computerId: string, includeHistory: boolean): ConnectionHealth {
    return connectionHealth(this.events(), computerId, this.now(), includeHistory);
  }

  private sampleConnected(at: number) {
    this.lastConnectedSample = at;
    this.append({ kind: 'up', at });
  }

  private append(event: ConnectionEvent) {
    const id = `${event.at}-${process.pid}-${this.sequence++}`;
    this.save(() => this.store.set(BUCKET, id, { id, event }));
    if (this.sequence % 100 === 0) this.prune();
  }

  private prune() {
    this.save(() => {
      const rows = this.store.list<{ id: string; event: ConnectionEvent }>(BUCKET)
        .sort((a, b) => a.event.at - b.event.at);
      const oldest = this.now() - MAX_AGE_MS;
      const excess = rows.length - MAX_EVENTS;
      this.store.transaction(() => {
        rows.forEach((row, index) => {
          if (index < excess || row.event.at < oldest) this.store.delete(BUCKET, row.id);
        });
      });
    });
  }

  /** Losing a history line must never take the daemon down with it. */
  private save(write: () => void) {
    try {
      write();
    } catch (error) {
      console.error(`[connection history] ${String(error)}`);
    }
  }
}

export type ConnectionSummary = NonNullable<AutomationRunData['connection']>;
export type OutageCause = 'drop' | 'daemon-restart' | 'server-restart' | 'sleep' | 'unknown';
export interface Outage {
  start: number;
  end: number;
  cause: OutageCause;
}

/** A restart that leaves the computer out longer than this is no longer explained by the restart. */
const RESTART_MS = 5 * 60_000;
const WAKE_MS = 3 * 60_000;

export function connectionOutages(events: ConnectionEvent[], to: number): Outage[] {
  const sorted = [...events].sort((a, b) => a.at - b.at).filter((event) => event.at <= to);
  const sleeps = sorted.flatMap((event) => (event.kind === 'sleep' ? [[event.from, event.at] as const] : []));
  const outages: Outage[] = [];
  let out: { start: number; restarted?: boolean; server?: boolean; gap?: boolean } | undefined;
  let connectedBefore = false;
  const close = (end: number) => {
    if (!out) return;
    const length = end - out.start;
    const naps = sleeps.filter(([from, woke]) => out!.start <= woke + SLEEP_MS && end >= from - 60_000);
    const asleep = naps.reduce((total, [from, woke]) =>
      total + Math.max(0, Math.min(end, woke) - Math.max(out!.start, from)), 0);
    const cause: OutageCause = naps.length
      ? length - asleep <= WAKE_MS ? 'sleep' : 'unknown'
      : out.gap ? 'unknown'
      : out.restarted ? (length <= RESTART_MS ? 'daemon-restart' : 'unknown')
      : out.server ? (length <= RESTART_MS ? 'server-restart' : 'unknown')
      : 'drop';
    outages.push({ start: out.start, end, cause });
    out = undefined;
  };
  for (const event of sorted) {
    if (event.kind === 'up') {
      close(event.at);
      connectedBefore = true;
    } else if (!connectedBefore) continue;
    else if (event.kind === 'down') {
      out ??= { start: event.at };
      if (event.code === 1012) out.server = true;
    } else if (event.kind === 'stop') {
      out ??= { start: event.at };
      out.restarted = true;
    } else if (event.kind === 'gap') {
      out ??= { start: event.from };
      out.gap = true;
    }
  }
  close(to);
  return outages;
}

const UNSTABLE_MS = 10 * 60_000;

export function connectionHealth(events: ConnectionEvent[], computerId: string, sampledAt: number, includeHistory: boolean): ConnectionHealth {
  const observed = events.filter(event => event.at <= sampledAt);
  const outages = connectionOutages(observed, sampledAt);
  const closes = new Set(observed.filter(event => event.kind === 'down').map(event => event.at));
  let previousDrop = -Infinity;
  let unstableUntil: number | undefined;
  for (const outage of outages) {
    if (!closes.has(outage.start) || outage.cause === 'sleep') continue;
    const recoveryAt = outage.start + UNSTABLE_MS;
    if (outage.start - previousDrop <= UNSTABLE_MS && recoveryAt > sampledAt) unstableUntil = recoveryAt;
    previousDrop = outage.start;
  }
  const result: ConnectionHealth = { computerId, sampledAt, unstableUntil };
  const firstUp = observed.find(event => event.kind === 'up')?.at;
  if (!includeHistory || firstUp === undefined) return result;
  // Leave one extra day for the Desktop's local day boundary.
  const from = sampledAt - (CONNECTION_HISTORY_DAYS + 1) * 24 * CONNECTION_HOUR_MS;
  const observedFrom = Math.max(firstUp, from);
  const entries: NonNullable<ConnectionHealth['history']>['outages'] = outages
    .filter(outage => outage.end > observedFrom && outage.end > outage.start)
    .map(outage => ({ ...outage, drop: closes.has(outage.start) && outage.cause !== 'sleep',
      cause: outage.cause === 'drop' ? 'unknown' : outage.cause }));
  // A suspended machine can resume its existing socket without seeing a close event.
  for (const event of observed) {
    if (event.kind === 'sleep' && event.at > observedFrom)
      entries.push({ start: event.from, end: event.at, drop: false, cause: 'sleep' });
  }
  result.history = { observedFrom, outages: entries };
  return result;
}

export function summarizeConnection(events: ConnectionEvent[], from: number, to: number): ConnectionSummary {
  const within = connectionOutages(events, to)
    .filter((outage) => outage.end > from && outage.start < to)
    .map((outage) => ({ ...outage, seconds: Math.round((outage.end - Math.max(outage.start, from)) / 1000) }));
  const of = (cause: OutageCause) => within.filter((outage) => outage.cause === cause);
  const total = (list: typeof within) => list.reduce((sum, outage) => sum + outage.seconds, 0);
  // An outage carried over a window's edge adds its time to both sides but is one drop.
  const down = of('drop');
  const drops = down.filter((outage) => outage.start >= from);
  // Nothing can be said about time before this computer was first recorded as connected.
  const firstUp = events.filter((event) => event.kind === 'up').reduce((first, event) => Math.min(first, event.at), to);
  const unrecorded = Math.max(0, Math.round((Math.min(firstUp, to) - from) / 1000));
  return {
    drops: drops.length,
    downSeconds: total(down),
    longestSeconds: Math.max(0, ...down.map((outage) => outage.seconds)),
    daemonRestarts: of('daemon-restart').length,
    serverRestarts: of('server-restart').length,
    sleeps: of('sleep').length,
    unknown: of('unknown').length,
    unknownSeconds: unrecorded + total(of('unknown')),
    ...(firstUp > from && firstUp < to ? { recordedFrom: new Date(firstUp).toISOString() } : {}),
    outages: drops.slice(-20).map((outage) => ({ at: new Date(outage.start).toISOString(), seconds: outage.seconds })),
  };
}
