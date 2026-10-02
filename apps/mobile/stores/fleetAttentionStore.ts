import { create } from 'zustand';

export interface FleetLane {
  workerId: string;
  repoId: string;
  title: string;
  blocked: boolean;
}

/** Unread worker results and permissions, mirrored for navigation outside Code. */
interface FleetAttentionState {
  lanes: FleetLane[];
  setLanes: (lanes: FleetLane[]) => void;
}
export const useFleetAttentionStore = create<FleetAttentionState>((set) => ({
  lanes: [],
  setLanes: (lanes) => set({ lanes }),
}));
export const fleetHasNews = (state: FleetAttentionState) => state.lanes.length > 0;
export function fleetNewsSummary(lanes: FleetLane[]): string {
  const blocked = lanes.filter((lane) => lane.blocked).length;
  const ready = lanes.length - blocked;
  return [ready ? `${ready} ready` : '', blocked ? `${blocked} need input` : ''].filter(Boolean).join(' · ');
}
