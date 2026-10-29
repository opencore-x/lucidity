import { createHash } from 'node:crypto';

export interface SessionRetention {
  /** Maximum idle processes per provider. Active turns are never evicted. */
  maxIdleSessions?: number;
  idleTtlMs?: number;
}

export interface SessionEvent {
  action: 'started' | 'resumed' | 'reused' | 'retained' | 'closed';
  sessionId?: string;
  requestId?: string;
  reason?:
    | 'idle'
    | 'capacity'
    | 'shutdown'
    | 'disconnected'
    | 'disabled'
    | 'configuration';
  durationMs?: number;
}

export type SessionObserver = (event: SessionEvent) => void;

/** Diagnostics must never change whether a prompt runs or a process closes. */
export function reportSession(
  observer: SessionObserver | undefined,
  event: SessionEvent,
): void {
  try {
    observer?.(event);
  } catch {
    /* Best-effort metadata only. */
  }
}

export function sessionBindingFingerprint(value: unknown): string {
  const ordered = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(ordered)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, item]) => [key, ordered(item)]),
          )
        : value;
  return createHash('sha256')
    .update(JSON.stringify(ordered(value)))
    .digest('hex');
}

export function resolveSessionRetention(
  retention: SessionRetention = {},
): Required<SessionRetention> {
  const maxIdleSessions = retention.maxIdleSessions ?? 2;
  const idleTtlMs = retention.idleTtlMs ?? 3 * 60_000;
  if (
    !Number.isInteger(maxIdleSessions) ||
    maxIdleSessions < 0 ||
    maxIdleSessions > 32
  )
    throw new Error('maxIdleSessions must be an integer from 0 to 32.');
  if (!Number.isInteger(idleTtlMs) || idleTtlMs < 0 || idleTtlMs > 3_600_000)
    throw new Error('idleTtlMs must be an integer from 0 to 3600000.');
  return { maxIdleSessions, idleTtlMs };
}

/** Idle process ownership. Reopening a session always waits for its old owner to exit. */
export class RetainedSessions<T> {
  private idle = new Map<
    string,
    { value: T; timer: ReturnType<typeof setTimeout> }
  >();
  private closing = new Map<string, Promise<void>>();
  private disposed = false;
  private readonly limit: number;
  private readonly idleMs: number;

  constructor(
    private readonly close: (value: T) => void | Promise<void>,
    private readonly connected: (value: T) => boolean,
    retention: SessionRetention = {},
    private readonly observer?: SessionObserver,
  ) {
    const limits = resolveSessionRetention(retention);
    this.limit = limits.maxIdleSessions;
    this.idleMs = limits.idleTtlMs;
  }

  async take(id?: string): Promise<T | undefined> {
    if (this.disposed) throw new Error('The provider is shutting down.');
    if (!id) return;
    await this.closing.get(id);
    if (this.disposed) throw new Error('The provider is shutting down.');
    const session = this.idle.get(id);
    if (!session) return;
    if (!this.connected(session.value)) {
      await this.evict(id, 'disconnected');
      return;
    }
    clearTimeout(session.timer);
    this.idle.delete(id);
    return session.value;
  }

  private evict(id: string, reason: SessionEvent['reason']): Promise<void> {
    const session = this.idle.get(id);
    if (!session) return this.closing.get(id) ?? Promise.resolve();
    clearTimeout(session.timer);
    this.idle.delete(id);
    const closing = Promise.resolve()
      .then(() => this.close(session.value))
      .then(() => {
        reportSession(this.observer, {
          action: 'closed',
          sessionId: id,
          reason,
        });
      })
      .finally(() => {
        if (this.closing.get(id) === closing) this.closing.delete(id);
      });
    this.closing.set(id, closing);
    return closing;
  }

  async keep(id: string, value: T): Promise<void> {
    if (
      this.disposed ||
      !this.connected(value) ||
      !this.limit ||
      !this.idleMs
    ) {
      const reason = this.disposed
        ? 'shutdown'
        : !this.connected(value)
          ? 'disconnected'
          : 'disabled';
      await this.close(value);
      reportSession(this.observer, { action: 'closed', sessionId: id, reason });
      return;
    }
    await this.evict(id, 'capacity');
    if (this.disposed) {
      await this.close(value);
      return;
    }
    const timer = setTimeout(() => {
      void this.evict(id, 'idle').catch(() => {});
    }, this.idleMs);
    timer.unref();
    this.idle.set(id, { value, timer });
    reportSession(this.observer, { action: 'retained', sessionId: id });
    while (this.idle.size > this.limit)
      await this.evict(this.idle.keys().next().value!, 'capacity');
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await Promise.all(
      [...this.idle.keys()].map((id) => this.evict(id, 'shutdown')),
    );
    await Promise.all(this.closing.values());
  }
}
