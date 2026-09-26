import { create } from 'zustand';

/**
 * The Lucid pill, for Fast mode and Chat: a small glass capsule floats over the app, so the
 * screens an instruction moves through stay in view.
 *
 * `presses` counts taps on the Lucid button. The pill turns each one into "start listening" or
 * "send what I said", depending on where it is.
 */
interface ActStoreState {
  active: boolean;
  presses: number;
  target: 'act' | 'ask';
  press: () => void;
  chat: () => void;
  setTarget: (target: 'act' | 'ask') => void;
  close: () => void;
}

export const useActStore = create<ActStoreState>()((set) => ({
  active: false,
  presses: 0,
  target: 'act',
  press: () => set((s) => ({ active: true, presses: s.presses + 1 })),
  chat: () => set((s) => ({ active: true, target: 'ask', presses: s.presses + 1 })),
  setTarget: (target) => set({ target }),
  close: () => set({ active: false, target: 'act' }),
}));
