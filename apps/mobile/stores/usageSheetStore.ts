import { create } from 'zustand';

export const useUsageSheetStore = create<{
  isPresented: boolean; open: () => void; close: () => void;
}>(set => ({ isPresented: false, open: () => set({ isPresented: true }), close: () => set({ isPresented: false }) }));
