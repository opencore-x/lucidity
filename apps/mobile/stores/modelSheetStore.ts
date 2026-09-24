import { create } from 'zustand';

/**
 * Drives one model/effort sheet. Level 0 shows models; level 1 replaces the
 * scrollable body with effort choices, without stacking another native modal.
 */
import type { ModelRole } from '@/stores/daemonConfigStore';

interface ModelSheetState {
  isPresented: boolean;
  level: number; // 0 = model, 1 = effort
  /** Which pair the sheet is editing — `chat` (Ask Lucid + voice) or `code` (coding turns).
   *  Set when a pill opens the sheet; the sheet reads/writes that role's model/effort. */
  role: ModelRole;
  open: (role: ModelRole) => void;
  close: () => void;
  /** Wired to the root sheet's post-animation onDismiss — reset the level for next time. */
  onDismissed: () => void;
  drillToEffort: () => void;
  back: () => void;
}

export const useModelSheetStore = create<ModelSheetState>((set) => ({
  isPresented: false,
  level: 0,
  role: 'chat',
  open: (role) => set({ isPresented: true, level: 0, role }),
  close: () => set({ isPresented: false }),
  onDismissed: () => set({ level: 0 }),
  drillToEffort: () => set({ level: 1 }),
  back: () => set({ level: 0 }),
}));
