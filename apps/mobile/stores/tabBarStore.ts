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
 * Deliberately only a `boolean` — the motion itself lives in `LucidTabBar`, which is the only
 * reader. Writers must be able to un-hide from anywhere, which is why the reveal is also wired to
 * navigation there: a scroll that ends in a push never reports its final `idle`.
 */
interface TabBarState {
  hidden: boolean;
  setHidden: (hidden: boolean) => void;
}

export const useTabBarStore = create<TabBarState>((set, get) => ({
  hidden: false,
  // Guarded: the scroll callback fires per frame, and an unconditional `set` would wake every
  // subscriber (the whole bar) on each one.
  setHidden: (hidden) => {
    if (get().hidden !== hidden) set({ hidden });
  },
}));
