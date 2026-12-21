/** Serialize reads per conversation, retaining an invalidation received while a
 * snapshot is in flight. The follow-up reads the new tail instead of losing it. */
export class HistoryReads {
  private pending = new Map<string, { promise: Promise<void>; next?: () => Promise<void> }>();

  run(key: string, read: () => Promise<void>, invalidated = true): Promise<void> {
    const pending = this.pending.get(key);
    if (pending) {
      if (invalidated) pending.next = read;
      return pending.promise;
    }
    const entry = { promise: Promise.resolve(), next: read as (() => Promise<void>) | undefined };
    // Defer the first read until the entry is registered, including synchronous
    // invalidations produced by an injected client or a cached response.
    entry.promise = Promise.resolve().then(async () => {
      try {
        while (entry.next) {
          const next = entry.next;
          entry.next = undefined;
          try { await next(); }
          catch (error) {
            // A newer invalidation still needs its read even if the stale request
            // failed. Without it, an off-screen conversation can miss that update.
            if (!entry.next) throw error;
          }
        }
      } finally {
        // Release in the same microtask as the final next check. A chained
        // promise.finally leaves a window that accepts and then drops new work.
        this.pending.delete(key);
      }
    });
    this.pending.set(key, entry);
    return entry.promise;
  }
}
