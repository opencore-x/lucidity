import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';

// expo-secure-store adapter for zustand's persist middleware (async getItem/setItem).
const secureStorage = {
  getItem: (name: string) => SecureStore.getItemAsync(name),
  setItem: (name: string, value: string) => SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => SecureStore.deleteItemAsync(name),
};

interface AttentionState {
  /** The last board Lucid wrote, or null if it has never written one on this device. */
  text: string | null;
  /** When the daemon composed it (ISO). Not when we received it — the phone and the Mac skew. */
  writtenAt: string | null;
  setAttention: (text: string, writtenAt: string) => void;
  clearAttention: () => void;
}

/**
 * Last-known attention board for the Deck's card (#320).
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
      text: null,
      writtenAt: null,
      setAttention: (text, writtenAt) => set({ text, writtenAt }),
      clearAttention: () => set({ text: null, writtenAt: null }),
    }),
    {
      name: 'lucidity-attention',
      storage: createJSONStorage(() => secureStorage),
      // Only the payload persists; the setters are rebuilt on each launch.
      partialize: (s) => ({ text: s.text, writtenAt: s.writtenAt }),
    }
  )
);
