import type { CodexConnection } from './codexRpc.js';
import { createHash } from 'node:crypto';

/** Rust maps may arrive in a different order; credentials never become a stored key. */
export function codexBindingFingerprint(value: unknown): string {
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

export interface CodexThread {
  thread: { id: string };
  model?: string;
  reasoningEffort?: string | null;
  cwd?: string;
}
export interface CodexSession {
  rpc: CodexConnection;
  thread: CodexThread;
  fingerprint: string;
}

/** Completed threads retain one transport; idle eviction still awaits the native exit. */
export class CodexSessions {
  private idle = new Map<
    string,
    CodexSession & { timer: ReturnType<typeof setTimeout> }
  >();
  private closing = new Map<string, Promise<void>>();
  private disposed = false;
  constructor(
    private readonly limit = 2,
    private readonly idleMs = 3 * 60_000,
  ) {}

  async take(id?: string): Promise<CodexSession | undefined> {
    if (!id) return;
    await this.closing.get(id);
    if (this.disposed) throw new Error('Codex is shutting down.');
    const session = this.idle.get(id);
    if (!session) return;
    clearTimeout(session.timer);
    this.idle.delete(id);
    if (session.rpc.isConnected === false) {
      await session.rpc.close();
      return;
    }
    session.rpc.setIdle?.(false);
    return session;
  }

  private evict(id: string): Promise<void> {
    const session = this.idle.get(id);
    if (!session) return this.closing.get(id) ?? Promise.resolve();
    clearTimeout(session.timer);
    this.idle.delete(id);
    const closing = Promise.resolve()
      .then(() => session.rpc.close())
      .finally(() => {
        if (this.closing.get(id) === closing) this.closing.delete(id);
      });
    this.closing.set(id, closing);
    return closing;
  }

  async keep(session: CodexSession): Promise<void> {
    const id = session.thread.thread.id;
    if (
      this.disposed ||
      session.rpc.isConnected === false ||
      !session.rpc.setIdle ||
      this.limit <= 0
    ) {
      await session.rpc.close();
      return;
    }
    await this.evict(id);
    if (this.disposed) {
      await session.rpc.close();
      return;
    }
    session.rpc.onRequest = undefined;
    session.rpc.setIdle(true);
    const timer = setTimeout(() => {
      void this.evict(id).catch(() => {});
    }, this.idleMs);
    timer.unref();
    this.idle.set(id, { ...session, timer });
    while (this.idle.size > this.limit)
      await this.evict(this.idle.keys().next().value!);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await Promise.all([...this.idle.keys()].map((id) => this.evict(id)));
    await Promise.all(this.closing.values());
  }
}
