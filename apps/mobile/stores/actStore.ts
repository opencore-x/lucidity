import { create } from 'zustand';
import { useVoiceOverlayStore } from './voiceOverlayStore';

/**
 * The Act pill: the Lucid button's quick mode. A small glass capsule floats over the app instead
 * of the voice overlay, so the screens an instruction moves through stay in view.
 *
 * `presses` counts taps on the Lucid button while Act is on. The pill turns each one into "start
 * listening" or "send what I said", depending on where it is, the same toggle the overlay's
 * waveform is.
 */
interface ActStoreState {
  active: boolean;
  presses: number;
  press: () => void;
  close: () => void;
}

export const useActStore = create<ActStoreState>()((set) => ({
  active: false,
  presses: 0,
  press: () => {
    // Never both at once: they share one microphone.
    useVoiceOverlayStore.getState().closeVoice();
    set((s) => ({ active: true, presses: s.presses + 1 }));
  },
  close: () => set({ active: false }),
}));
