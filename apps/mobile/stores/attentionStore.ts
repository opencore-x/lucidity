import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';

// expo-secure-store adapter for zustand's persist middleware (async getItem/setItem).
const secureStorage = {
  getItem: (name: string) => SecureStore.getItemAsync(name),
  setItem: (name: string, value: string) => SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => SecureStore.deleteItemAsync(name),
};

export interface AttentionBoardEntry {
  /** Short all-caps eyebrow ("WORK"). Absent → the card falls back to ATTENTION. */
  label?: string;
  text: string;
  taskId?: string;
}

interface AttentionState {
  /** The boards Lucid last wrote. Empty until it has written any on this device. */
  boards: AttentionBoardEntry[];
  /** When the daemon composed it (ISO). Not when we received it — the phone and the Mac skew. */
  writtenAt: string | null;
  setAttention: (boards: AttentionBoardEntry[], writtenAt: string) => void;
  clearAttention: () => void;
}

/**
 * Last-known attention boards for the Deck (#320).
 *
 * Persisted precisely so a cold open is never blank: the daemon pushes a board when it composes
 * one, and this is what paints instantly on next launch while the socket is still connecting.
 * Staleness is the accepted tradeoff of that model — if the Mac has been asleep you get
 * yesterday's board, which beats an empty one, and `writtenAt` is rendered on the card so it's
 * never passed off as current.
 */
export const useAttentionStore = create<AttentionState>()(
  persist(
    (set) => ({
      boards: [],
      writtenAt: null,
      setAttention: (boards, writtenAt) => set({ boards, writtenAt }),
      clearAttention: () => set({ boards: [], writtenAt: null }),
    }),
    {
      // -v2: the payload went from one board to an array. A fresh key rather than a migration —
      // the old value is a single day's boards, not something worth carrying forward.
      name: 'lucidity-attention-v2',
      storage: createJSONStorage(() => secureStorage),
      // Only the payload persists; the setters are rebuilt on each launch.
      partialize: (s) => ({ boards: s.boards, writtenAt: s.writtenAt }),
    }
  )
);
