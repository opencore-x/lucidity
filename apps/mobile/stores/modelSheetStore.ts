import { create } from 'zustand';
import type { ModelRole } from '@/stores/daemonConfigStore';
import type { AgentCommandContext, ComputerProvider } from '@lucidity/shared';

export type ModelSheetTarget = {
  context: AgentCommandContext;
  provider: ComputerProvider;
  resume?: string;
};

interface ModelSheetState {
  isPresented: boolean;
  /** Which pair the sheet is editing — `chat` (Ask Lucid + voice) or `code` (coding turns).
   *  Set when a pill opens the sheet; the sheet reads/writes that role's model/effort. */
  role: ModelRole;
  target?: ModelSheetTarget;
  open: (role: ModelRole, target?: ModelSheetTarget) => void;
  close: () => void;
}

export const useModelSheetStore = create<ModelSheetState>((set) => ({
  isPresented: false,
  role: 'chat',
  open: (role, target) =>
    set({
      isPresented: true,
      role,
      target: role === 'code' ? target : undefined,
    }),
  close: () => set({ isPresented: false }),
}));
