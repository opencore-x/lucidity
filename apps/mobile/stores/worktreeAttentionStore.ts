import { create } from 'zustand';

export interface AttentionLane {
  workerId: string;
  repoId: string;
  title: string;
  blocked: boolean;
}

/** Unread worker results and permissions, mirrored for navigation outside Code. */
interface WorktreeAttentionState {
  lanes: AttentionLane[];
  setLanes: (lanes: AttentionLane[]) => void;
}
export const useWorktreeAttentionStore = create<WorktreeAttentionState>((set) => ({
  lanes: [],
  setLanes: (lanes) => set({ lanes }),
}));
export const worktreesHaveNews = (state: WorktreeAttentionState) => state.lanes.length > 0;
export function worktreeNewsSummary(lanes: AttentionLane[]): string {
  const blocked = lanes.filter((lane) => lane.blocked).length;
  const ready = lanes.length - blocked;
  return [ready ? `${ready} ready` : '', blocked ? `${blocked} need input` : ''].filter(Boolean).join(' · ');
}
