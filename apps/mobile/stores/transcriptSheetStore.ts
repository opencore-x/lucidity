import { create } from 'zustand';

/**
 * Whether the read-only Chat transcript is presented: the whole conversation behind a reply in the
 * Lucid pill. A store because the pill opens it while the tab layout mounts it, and neither is an
 * ancestor of the other.
 *
 * Follows the app's sheet convention: presentation is state-driven and never poked imperatively
 * through a ref. See `stores/sheetStore.ts` for the reasoning.
 */
interface TranscriptSheetState {
  open: boolean;
  show: () => void;
  close: () => void;
}

export const useTranscriptSheetStore = create<TranscriptSheetState>()((set) => ({
  open: false,
  show: () => set({ open: true }),
  close: () => set({ open: false }),
}));
