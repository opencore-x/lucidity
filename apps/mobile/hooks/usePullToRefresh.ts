import { useCallback, useRef, useState } from 'react';

/** A query refetch owns its error state; only this control's gesture owns its spinner.
 * Background invalidation must not start iOS's native pull-to-refresh offset animation.
 */
export function usePullToRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const pending = useRef(false);
  const onRefresh = useCallback(() => {
    if (pending.current) return;
    pending.current = true;
    setRefreshing(true);
    void Promise.resolve()
      .then(refetch)
      // Query errors are shown by the screen, including failed manual refreshes.
      .catch(() => {})
      .finally(() => {
        pending.current = false;
        setRefreshing(false);
      });
  }, [refetch]);
  return { refreshing, onRefresh };
}
