import * as React from 'react';

import { useFleet } from '@/hooks/useFleet';

type Fleet = ReturnType<typeof useFleet>;

const FleetContext = React.createContext<Fleet | null>(null);

/** Persistent worktree state outlives the selected conversation. */
export function FleetProvider({ children }: { children: React.ReactNode }) {
  const fleet = useFleet();
  return <FleetContext.Provider value={fleet}>{children}</FleetContext.Provider>;
}

export function useFleetState(): Fleet {
  const v = React.useContext(FleetContext);
  if (!v) throw new Error('useFleetState must be used within a FleetProvider');
  return v;
}
