import { create } from 'zustand';

/**
 * Whether the floating tab bar is currently slid out of the way.
 *
 * The bar is a sibling of every scene rather than a native `UITabBar`, so nothing hides it for us
 * the way iOS 26's scroll-minimize behaviour hides a real one. This is the channel a scrolling
 * surface uses to ask for the same effect: the chat sets it while the transcript is under the
 * finger (or coasting) and clears it the moment the scroll settles, so reading history gets the
 * whole page and the bar comes back without being asked for.
 *
 * The motion lives in `LucidTabBar`. Navigation can always clear the request, including when a
 * scroll ends in a push and never reports its final `idle`.
 */
interface TabBarState {
  hidden: boolean;
  /** Compact selectable Code lets Stop travel with the rest of the bar during a drag. */
  hideWhileStopping: boolean;
  setHidden: (hidden: boolean, hideWhileStopping?: boolean) => void;
}

export function tabBarHiddenDuringScroll(state: TabBarState, stopping: boolean): boolean {
  return state.hidden && (!stopping || state.hideWhileStopping);
}

export const useTabBarStore = create<TabBarState>((set, get) => ({
  hidden: false,
  hideWhileStopping: false,
  // Guarded: the scroll callback fires per frame, and an unconditional `set` would wake every
  // subscriber (the whole bar) on each one.
  setHidden: (hidden, hideWhileStopping = false) => {
    const current = get();
    const hideStop = hidden && hideWhileStopping;
    if (current.hidden !== hidden || current.hideWhileStopping !== hideStop) {
      set({ hidden, hideWhileStopping: hideStop });
    }
  },
}));
