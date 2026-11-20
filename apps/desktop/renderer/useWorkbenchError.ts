import { useEffect, useRef, useSyncExternalStore } from 'react';
import { WorkbenchNotices } from '../src/workbenchNotices';

export function useWorkbenchError(checkHealth?: () => Promise<{ available: boolean; issue?: 'daemon_updating' }>) {
  const ref = useRef<WorkbenchNotices | null>(null);
  const store = ref.current ??= new WorkbenchNotices();
  const notices = useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => {
    let disposed = false, inFlight = false, failures = 0, nextProbe = 0;
    const tick = async () => {
      store.tick();
      if (!checkHealth || inFlight || !store.needsProbe() || Date.now() < nextProbe || document.hidden) return;
      inFlight = true;
      const token = store.probeToken();
      try {
        const result = await checkHealth();
        if (disposed || token !== store.probeToken()) return;
        if (result.available) { store.recovered(token); failures = 0; }
        else {
          store.probeFailed(token); failures++;
          if (result.issue) store.report('Computer update in progress; new work is paused', undefined, { background: true, code: result.issue });
        }
      } catch { if (!disposed) { store.probeFailed(token); failures++; } }
      finally { inFlight = false; nextProbe = Date.now() + Math.min(30_000, 2000 * 2 ** Math.min(failures, 4)); }
    };
    const timer = setInterval(() => void tick(), 500);
    return () => { disposed = true; clearInterval(timer); };
  }, [store, checkHealth]);
  return [notices, store.report, store.connection, store.updateSnapshot, store.dismiss, store] as const;
}
