import { create } from 'zustand';

/**
 * Which surface of the global Lucid overlay is showing (#326).
 *
 * **The two are mutually exclusive, and that's enforced here rather than left to callers.** They
 * are different kinds of window-level presentation — the voice overlay is an RN `Modal` (its own
 * `UIWindow`), the transcript is a SwiftUI sheet presented from a Host in the main window — and
 * having both up at once hung the app: closing the sheet left the Modal stranded, its full-screen
 * backdrop swallowing every touch while the UI still rendered normally. It looked frozen.
 *
 * Opening either closes the other, so that state can't be reached at all.
 */
interface VoiceOverlayState {
  /** The waveform + glow overlay is up. */
  voiceOpen: boolean;
  /** The read-only transcript sheet is presented. Never true at the same time as `voiceOpen`. */
  sheetOpen: boolean;
  openVoice: () => void;
  closeVoice: () => void;
  openSheet: () => void;
  closeSheet: () => void;
  /**
   * Words the Act pill couldn't act on, handed to Lucid. The overlay opens and sends them as a
   * spoken turn instead of listening, then clears this.
   */
  pendingAsk: string | null;
  handOff: (text: string) => void;
  takePendingAsk: () => string | null;
}

/**
 * Presentation state for the global voice overlay and transcript sheet.
 *
 * A store rather than provider state because two of its callers sit outside `LucidProvider`'s
 * subtree in practice — the tab layout mounts the surfaces, while `LucidAccessory` (a direct child
 * of `NativeTabs`) has to be able to open the sheet. Zustand is the app's existing answer to that,
 * the same way `modelSheetStore` reaches `GlobalModelSheet` from the root layout.
 *
 * Note the sheet follows the app's sheet convention: `isPresented` is state-driven and never
 * poked imperatively through a ref. See `stores/sheetStore.ts` for the reasoning.
 */
export const useVoiceOverlayStore = create<VoiceOverlayState>()((set, get) => ({
  voiceOpen: false,
  sheetOpen: false,
  pendingAsk: null,
  handOff: (text) => set({ pendingAsk: text, voiceOpen: true, sheetOpen: false }),
  takePendingAsk: () => {
    const text = get().pendingAsk;
    if (text) set({ pendingAsk: null });
    return text;
  },
  openVoice: () => set({ voiceOpen: true, sheetOpen: false }),
  closeVoice: () => set({ voiceOpen: false }),
  openSheet: () => set({ sheetOpen: true, voiceOpen: false }),
  closeSheet: () => set({ sheetOpen: false }),
}));
