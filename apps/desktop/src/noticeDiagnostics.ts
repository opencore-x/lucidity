import type { NoticeKind } from './workbenchNotices';

export interface NoticeDiagnostic {
  incident: number;
  type: NoticeKind;
  scope: 'computer' | 'worktree' | 'app';
  occurrences: number;
  recurrence: number;
  firstSeenAt: number;
  lastSeenAt: number;
  dismissedAt?: number;
  recoveredAt?: number;
  scopeEndedAt?: number;
}
const MAX_INCIDENTS = 128;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Session-local, fixed-schema telemetry. Never accepts messages, user IDs, paths or payloads. */
export class NoticeDiagnostics {
  private records: NoticeDiagnostic[] = [];
  private recurrences = new Map<NoticeKind, number>();
  private dropped = 0;
  private startedAt: number;
  private resetRevision = 0;
  private resetListeners = new Set<() => void>();
  constructor(private now = Date.now) { this.startedAt = now(); }
  subscribeReset = (listener: () => void) => { this.resetListeners.add(listener); return () => { this.resetListeners.delete(listener); }; };
  resetVersion = () => this.resetRevision;
  private prune() {
    const remaining = this.records.filter(item => this.now() - item.lastSeenAt <= MAX_AGE_MS).slice(-MAX_INCIDENTS);
    this.dropped += this.records.length - remaining.length;
    this.records = remaining;
  }
  occurrence(incident: number, type: NoticeKind, scope: NoticeDiagnostic['scope']) {
    this.prune();
    const record = this.records.find(item => item.incident === incident);
    if (record) { record.occurrences++; record.lastSeenAt = this.now(); }
    else {
      const recurrence = (this.recurrences.get(type) ?? 0) + 1;
      this.recurrences.set(type, recurrence);
      this.records.push({ incident, type, scope, occurrences: 1, recurrence, firstSeenAt: this.now(), lastSeenAt: this.now() });
    }
    this.prune();
  }
  event(incident: number, event: 'dismissedAt' | 'recoveredAt' | 'scopeEndedAt') {
    const record = this.records.find(item => item.incident === incident);
    if (record) record[event] ??= this.now();
    this.prune();
  }
  clear() {
    this.records = []; this.recurrences.clear(); this.dropped = 0; this.startedAt = this.now();
    this.resetRevision++;
    for (const listener of this.resetListeners) listener();
  }
  report() {
    this.prune();
    return { version: 1, collection: 'this desktop session only', startedAt: this.startedAt, generatedAt: this.now(),
      limits: { maximumIncidents: MAX_INCIDENTS, maximumAgeMs: MAX_AGE_MS }, droppedIncidents: this.dropped,
      incidents: this.records.map(record => ({ ...record })) };
  }
}
