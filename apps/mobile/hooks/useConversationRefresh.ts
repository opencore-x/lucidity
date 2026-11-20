import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/** The visible transcript must repair missed pushes even when its socket stayed
 * open during a short background visit. All work here is read-only. */
export function useConversationRefresh(scope: string | null, available: boolean, refresh: () => Promise<void>) {
  const read = useRef(refresh);
  useEffect(() => { read.current = refresh; }, [refresh]);
  useEffect(() => {
    if (!scope || !available) return;
    let closed = false;
    let foreground = AppState.currentState === 'active';
    let busy = false;
    let again = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      if (closed || !foreground) return;
      clearTimeout(timer);
      if (busy) { again = true; return; }
      busy = true;
      try { await read.current(); failures = 0; }
      catch { failures++; /* Keep cached content while the read recovers. */ }
      finally {
        busy = false;
        if (!closed && foreground) {
          const delay = again ? 0 : failures ? Math.min(30_000, 3_000 * 2 ** Math.min(failures - 1, 4)) : 30_000;
          again = false;
          timer = setTimeout(() => { void check(); }, delay);
        }
      }
    };
    const subscription = AppState.addEventListener('change', state => {
      const returning = !foreground && state === 'active';
      foreground = state === 'active';
      if (!foreground) clearTimeout(timer);
      if (returning) { failures = 0; void check(); }
    });
    void check();
    return () => { closed = true; clearTimeout(timer); subscription.remove(); };
  }, [scope, available]);
}
