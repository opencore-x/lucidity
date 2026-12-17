import { useEffect, useState } from 'react';

const RESTORE_INDICATOR_DELAY_MS = 250;

/** A fresh connection can restore the list while the existing workspace stays interactive. */
export function useWorkspaceRestore(computerId: string | undefined, load: () => Promise<void>, showIndicator: boolean) {
  const [loadingComputer, setLoadingComputer] = useState<string>();

  useEffect(() => {
    setLoadingComputer(undefined);
    if (!computerId) return;
    let current = true;
    const timer = showIndicator
      ? setTimeout(() => setLoadingComputer(computerId), RESTORE_INDICATOR_DELAY_MS)
      : undefined;
    const settled = () => {
      clearTimeout(timer);
      if (current) setLoadingComputer(undefined);
    };
    void load().then(settled, settled);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [computerId, load, showIndicator]);

  return !!computerId && loadingComputer === computerId;
}
