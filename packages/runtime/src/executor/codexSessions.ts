import type { CodexConnection } from './codexRpc.js';
import { RetainedSessions, type SessionObserver } from './sessionRetention.js';
export { sessionBindingFingerprint as codexBindingFingerprint } from './sessionRetention.js';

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

/** Completed threads retain one transport; eviction awaits the native exit. */
export class CodexSessions {
  private readonly pool: RetainedSessions<CodexSession>;
  constructor(limit = 2, idleMs = 3 * 60_000, observer?: SessionObserver) {
    this.pool = new RetainedSessions(
      (session) => session.rpc.close(),
      (session) => session.rpc.isConnected !== false && !!session.rpc.setIdle,
      { maxIdleSessions: limit, idleTtlMs: idleMs },
      observer,
    );
  }

  async take(id?: string): Promise<CodexSession | undefined> {
    const session = await this.pool.take(id);
    session?.rpc.setIdle?.(false);
    return session;
  }

  async keep(session: CodexSession): Promise<void> {
    session.rpc.onRequest = undefined;
    session.rpc.setIdle?.(true);
    await this.pool.keep(session.thread.thread.id, session);
  }

  dispose(): Promise<void> {
    return this.pool.dispose();
  }
}
