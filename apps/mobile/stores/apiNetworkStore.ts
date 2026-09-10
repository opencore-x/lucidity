import { create } from 'zustand';
/** REST reachability is independent of the AI relay and the computer's presence. */
export const useApiNetworkStore = create<{
  status: 'unknown' | 'online' | 'offline';
  checkedAt: number | null;
}>(() => ({ status: 'unknown', checkedAt: null }));
