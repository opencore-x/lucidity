import { create } from 'zustand';

/**
 * Drives the composer's model/effort BottomSheet (a two-level native sheet, mirroring the
 * task sheet's stacked-recursion). `level` 0 is "Select model"; drilling in presents the
 * "Effort" sheet stacked on top (`level` 1). State-driven, like `sheetStore` — the native
 * `BottomSheet` reads `isPresented`/`level`, never an imperative ref.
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
