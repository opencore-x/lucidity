import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

export type ConversationRefresh = {
  scope: string | null;
  loading: boolean;
  available: boolean;
  retry: () => void;
};

/** The visible transcript must repair missed pushes even when its socket stayed
 * open during a short background visit. All work here is read-only. */
export function useConversationRefresh(scope: string | null, available: boolean, refresh: () => Promise<void>): ConversationRefresh {
  const read = useRef(refresh);
  const manual = useRef<{ scope: string; check: () => void } | null>(null);
  const [loadingScope, setLoadingScope] = useState<string | null>(null);
  const retry = useCallback(() => {
    const current = manual.current;
    if (current && current.scope === scope) current.check();
  }, [scope]);
  useEffect(() => { read.current = refresh; }, [refresh]);
  useEffect(() => {
    if (!scope || !available) {
      setLoadingScope(null);
      return;
    }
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
      setLoadingScope(scope);
      try { await read.current(); failures = 0; }
      catch { failures++; /* Keep cached content while the read recovers. */ }
      finally {
        busy = false;
        if (!closed) {
          setLoadingScope(null);
        }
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
      if (!foreground) {
        clearTimeout(timer);
        setLoadingScope(null);
      }
      if (returning && busy) setLoadingScope(scope);
      if (returning) { failures = 0; void check(); }
    });
    manual.current = { scope, check: () => { if (!busy) void check(); } };
    void check();
    return () => { closed = true; manual.current = null; clearTimeout(timer); subscription.remove(); };
  }, [scope, available]);
  const loading = !!scope && available && loadingScope === scope;
  return useMemo(() => ({ scope, loading, available, retry }), [scope, loading, available, retry]);
}
