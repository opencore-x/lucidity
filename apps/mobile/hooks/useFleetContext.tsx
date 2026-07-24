import * as React from 'react';

import { useFleet } from '@/hooks/useFleet';

type Fleet = ReturnType<typeof useFleet>;

const FleetContext = React.createContext<Fleet | null>(null);

/**
 * One fleet, shared by the board (`(code)/index`) and each worker's own screen
 * (`(code)/worker/[id]`). `useFleet` keeps its lanes in local component state, so a worker route
 * that called it directly would spin up a second, empty fleet. Drilling into a worker is a real
 * navigation now — a pushed stack screen, not an in-screen toggle — so the state has to live above
 * both routes. Mounted in `(code)/_layout` for exactly that reason.
 */
export function FleetProvider({ children }: { children: React.ReactNode }) {
  const fleet = useFleet();
  return <FleetContext.Provider value={fleet}>{children}</FleetContext.Provider>;
}

export function useFleetState(): Fleet {
  const v = React.useContext(FleetContext);
  if (!v) throw new Error('useFleetState must be used within a FleetProvider');
  return v;
}
