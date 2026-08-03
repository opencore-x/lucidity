import { useEffect, useRef } from 'react';
import { create } from 'zustand';

/**
 * The "cut this reply short" action, published by whichever chat screen is focused and streaming,
 * so the tab bar can wear it.
 *
 * A store rather than a prop because the two are siblings, not relatives: `sending` is computed
 * inside each Code screen from its own session's messages, while `LucidTabBar` is rendered by the
 * tab navigator in `app/(tabs)/_layout.tsx`. Same shape and same reasoning as `voiceOverlayStore`.
 *
 * Why the tab bar owns stop at all: it used to be a red fab floating over the transcript in the
 * left thumb arc — squarely where you swipe to scroll history, which is how turns got cancelled by
 * accident. The tab bar is somewhere your thumb only goes on purpose. The fab still covers the one
 * case the bar can't (keyboard up, bar behind the keys); see `StopReplyFab` in `lucidChat.tsx`.
 */
interface ChatStopState {
  /** Non-null exactly while a focused chat surface has a reply in flight. */
  onStop: (() => void) | null;
  setStop: (fn: (() => void) | null) => void;
}

export const useChatStopStore = create<ChatStopState>()((set) => ({
  onStop: null,
  // Object form, not `set(fn)` — zustand reads a bare function argument as an updater, which would
  // silently *call* the action instead of storing it.
  setStop: (fn) => set({ onStop: fn }),
}));

/**
 * Publish this screen's stop action while `active` (i.e. focused AND streaming).
 *
 * Gate on focus, not just on streaming: a worker screen pushed over the board leaves the board
 * mounted and possibly still streaming its own session, and the two would otherwise fight over the
 * single slot. The same `focused` flag already gates the mic on both screens.
 *
 * The cleanup clears only if we're still the registered action — during a pop the outgoing screen's
 * cleanup and the returning screen's effect can interleave, and an unconditional clear would wipe
 * the one that just arrived.
 */
export function useRegisterChatStop(active: boolean, onStop: () => void) {
  // Read at press time, never at registration time, so the order these two effects run in doesn't
  // matter — the published closure always calls whatever the last render handed us.
  const latest = useRef(onStop);
  useEffect(() => {
    latest.current = onStop;
  }, [onStop]);

  useEffect(() => {
    if (!active) return;
    const fn = () => latest.current();
    useChatStopStore.getState().setStop(fn);
    return () => {
      if (useChatStopStore.getState().onStop === fn) useChatStopStore.getState().setStop(null);
    };
  }, [active]);
}
