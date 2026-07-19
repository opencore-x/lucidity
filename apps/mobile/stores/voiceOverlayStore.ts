import { create } from 'zustand';

/**
 * Which surface of the global Lucid overlay is showing (#326).
 *
 * Two independent surfaces, deliberately not one enum with a "both" case: the transcript sheet can
 * outlive the voice overlay (you dismiss the waveform but keep reading), and the voice overlay can
 * be summoned while the sheet is open.
 */
interface VoiceOverlayState {
  /** The waveform + glow overlay is up. */
  voiceOpen: boolean;
  /** The read-only transcript sheet is presented. */
  sheetOpen: boolean;
  openVoice: () => void;
  closeVoice: () => void;
  openSheet: () => void;
  closeSheet: () => void;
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
export const useVoiceOverlayStore = create<VoiceOverlayState>()((set) => ({
  voiceOpen: false,
  sheetOpen: false,
  openVoice: () => set({ voiceOpen: true }),
  closeVoice: () => set({ voiceOpen: false }),
  openSheet: () => set({ sheetOpen: true }),
  closeSheet: () => set({ sheetOpen: false }),
}));
