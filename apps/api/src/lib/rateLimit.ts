/**
 * A small in-process fixed-window rate limiter.
 *
 * Exists for the handle endpoints: `by-handle` and `handle-available` let a caller
 * probe whether an arbitrary handle exists, which is a user-enumeration surface. The
 * limit is not there to stop abuse cold, it's there to make scraping the handle
 * namespace slow enough to be pointless.
 *
 * KNOW ITS LIMIT: state is per-process. Render can run more than one instance, and
 * each keeps its own counters, so the effective ceiling is `limit * instances` and a
 * restart clears everything. That is an acceptable trade for a probe-slowing guard
 * and NOT acceptable for anything that must be enforced exactly (billing, login
 * attempts, quota) — those need shared state (Redis/Postgres), not this.
 */

interface Window {
  count: number;
  resetAt: number;
}

const windows = new Map<string, Window>();

// Bound the map so a flood of distinct keys can't grow it without end. Well above any
// legitimate working set; when exceeded we drop already-expired entries first and, if
// that isn't enough, clear wholesale — losing counters is a smaller problem than
// leaking memory in a long-lived process.
const MAX_KEYS = 10_000;

function sweep(now: number): void {
  for (const [key, w] of windows) {
    if (w.resetAt <= now) windows.delete(key);
  }
  if (windows.size > MAX_KEYS) windows.clear();
}

/**
 * Consume one unit against `key`. Returns whether the caller is still under the
 * limit; false means they've exhausted the window.
 */
export function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  if (windows.size > MAX_KEYS) sweep(now);

  const existing = windows.get(key);
  if (!existing || existing.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }

  existing.count += 1;
  return existing.count <= limit;
}

/** Seconds until `key`'s window resets — for a Retry-After header. Min 1, so a
 *  sub-second remainder never renders as "retry after 0". */
export function rateLimitRetryAfter(key: string): number {
  const w = windows.get(key);
  if (!w) return 1;
  return Math.max(1, Math.ceil((w.resetAt - Date.now()) / 1000));
}

/** Test seam — drops all counters. */
export function resetRateLimits(): void {
  windows.clear();
}
