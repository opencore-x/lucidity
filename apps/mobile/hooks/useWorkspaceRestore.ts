import { useEffect, useState } from 'react';

const RESTORE_INDICATOR_DELAY_MS = 250;

/** A fresh connection can restore the list while the existing workspace stays interactive. */
export function useWorkspaceRestore(computerId: string | undefined, load: () => Promise<void>) {
  const [loading, setLoading] = useState<{ computerId: string; load: typeof load }>();

  useEffect(() => {
    setLoading(undefined);
    if (!computerId) return;
    let current = true;
    const timer = setTimeout(() => setLoading({ computerId, load }), RESTORE_INDICATOR_DELAY_MS);
    const settled = () => {
      clearTimeout(timer);
      if (current) setLoading(undefined);
    };
    void load().then(settled, settled);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [computerId, load]);

  return !!loading && loading.computerId === computerId && loading.load === load;
}
