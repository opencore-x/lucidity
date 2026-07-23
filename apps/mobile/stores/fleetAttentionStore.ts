import { create } from 'zustand';
import type { WorkerStatus } from '@lucidity/shared';

/** A worker lane, mirrored for the Code chat's inline workers strip. */
export interface FleetLane {
  workerId: string;
  title: string;
  status: WorkerStatus;
}

/**
 * Cross-tab pull-back for the Fleet (#344).
 *
 * The Fleet runs in the background whether or not its sheet is open — you fan out, then go do
 * other things. This store mirrors "what the fleet needs while you're not looking at it" so the
 * tab-bar accessory and the Code tab can pull you back: how many workers are awaiting review or
 * blocked, and whether the whole fan-out finished. `ConductorPanel` writes it (and clears it the
 * moment you're viewing the fleet); the accessory + Code tab read it.
 *
 * Not persisted — it's live state about an in-flight fleet, meaningless across launches.
 */
interface FleetAttentionState {
  /** Workers that finished a turn and await your review. */
  review: number;
  /** Workers blocked, conflicted, or failed. */
  blocked: number;
  /** The fan-out finished integrating while you were away. */
  done: boolean;
  /** Set by the accessory to ask the Code tab to reopen the full-screen Fleet. */
  openRequested: boolean;
  /** The current fleet's worker lanes, mirrored ALWAYS (even while open) so the Code chat can show
   *  an inline workers strip. Empty when there's no active fleet. */
  lanes: FleetLane[];
  set: (s: { review: number; blocked: number; done: boolean }) => void;
  setLanes: (lanes: FleetLane[]) => void;
  requestOpen: () => void;
  /** Read-and-clear the reopen request; returns whether one was pending. */
  consumeOpen: () => boolean;
  clear: () => void;
}

export const useFleetAttentionStore = create<FleetAttentionState>((set, get) => ({
  review: 0,
  blocked: 0,
  done: false,
  openRequested: false,
  lanes: [],
  set: ({ review, blocked, done }) => set({ review, blocked, done }),
  setLanes: (lanes) => set({ lanes }),
  requestOpen: () => set({ openRequested: true }),
  consumeOpen: () => {
    const was = get().openRequested;
    if (was) set({ openRequested: false });
    return was;
  },
  clear: () => set({ review: 0, blocked: 0, done: false }),
}));

/** Is there fleet news awaiting you? */
export const fleetHasNews = (s: Pick<FleetAttentionState, 'review' | 'blocked' | 'done'>) =>
  s.review > 0 || s.blocked > 0 || s.done;

/** A short summary line for the pull-back surfaces ("2 ready · 1 blocked"). */
export function fleetNewsSummary(s: { review: number; blocked: number; done: boolean }): string {
  const parts: string[] = [];
  if (s.review) parts.push(`${s.review} ready`);
  if (s.blocked) parts.push(`${s.blocked} blocked`);
  if (parts.length === 0) return s.done ? 'Fleet done' : '';
  return parts.join(' · ');
}
