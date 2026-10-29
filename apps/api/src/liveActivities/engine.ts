import { codingActivityIsRunning, codingActivityOrder, type CodingActivitySnapshot } from '@lucidity/shared';

export type ActivityState = {
  sessions: CodingActivitySnapshot['sessions']; total: number; running: number;
  attention: number; connected: boolean; updatedAt: number;
};
export function activityState(snapshot: CodingActivitySnapshot, connected: boolean, now: number): ActivityState {
  return { sessions: [...snapshot.sessions].sort(codingActivityOrder).slice(0, 3),
    total: snapshot.sessions.length, running: snapshot.sessions.filter(s => codingActivityIsRunning(s.phase)).length,
    attention: snapshot.sessions.filter(s => s.phase === 'needs_input').length, connected, updatedAt: now };
}
export function activityPayload(state: ActivityState, timestamp: number) {
  return { aps: { timestamp, event: state.total === 0 ? 'end' : 'update',
    'content-state': state, 'stale-date': state.connected ? timestamp + 180 : timestamp,
    ...(state.total === 0 ? { 'dismissal-date': timestamp + 120 } : {}) } };
}

type Entry = { snapshot: CodingActivitySnapshot; connected: boolean; receivedAt: number; owner: object };
/** Per authenticated account, owned by the current daemon socket. No conversation frames are consumed. */
export class CodingActivityRelay {
  private entries = new Map<string, Entry>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private sending = new Set<string>();
  constructor(private deliver: (userId: string, computerId: string, state: ActivityState) => Promise<void>,
    private now = () => Math.floor(Date.now() / 1000), private delay = 5000) {}
  accept(userId: string, owner: object, snapshot: CodingActivitySnapshot) {
    const previous = this.entries.get(userId);
    if (previous?.owner === owner && snapshot.revision <= previous.snapshot.revision) return false;
    this.entries.set(userId, { snapshot, owner, connected: true, receivedAt: this.now() });
    this.schedule(userId); return true;
  }
  disconnect(userId: string, owner: object) {
    const entry = this.entries.get(userId);
    if (entry?.owner !== owner) return;
    entry.connected = false; this.schedule(userId);
  }
  current(userId: string) {
    const entry = this.entries.get(userId);
    if (!entry) return null;
    if (this.now() - entry.receivedAt > 8 * 3600) { this.forget(userId); return null; }
    return { computerId: entry.snapshot.computerId,
      state: activityState(entry.snapshot, entry.connected && this.now() - entry.receivedAt < 180, entry.receivedAt) };
  }
  sweep() { for (const userId of this.entries.keys()) this.current(userId); }
  forget(userId: string) { clearTimeout(this.timers.get(userId)); this.timers.delete(userId); this.entries.delete(userId); }
  schedule(userId: string) {
    if (this.timers.has(userId)) return;
    const timer = setTimeout(() => { this.timers.delete(userId); void this.flush(userId); }, this.delay);
    timer.unref?.(); this.timers.set(userId, timer);
  }
  async flush(userId: string) {
    if (this.sending.has(userId)) { this.schedule(userId); return; }
    const current = this.current(userId); if (!current) return;
    this.sending.add(userId);
    try { await this.deliver(userId, current.computerId, current.state); }
    catch { /* Heartbeat/token registration retries; never log tokens. Stale-date remains the fallback. */ }
    finally { this.sending.delete(userId); }
  }
}
