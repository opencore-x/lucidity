import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';

const secureStorage = {
  getItem: (name: string) => SecureStore.getItemAsync(name),
  setItem: (name: string, value: string) => SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => SecureStore.deleteItemAsync(name),
};

interface HandlePromptState {
  isPresented: boolean;
  /** One offer per launch, whether it came from us or from a button. */
  shownThisSession: boolean;
  dismissCount: number;
  lastDismissedAt: number | null;
  /** False until the saved counts are read. Deciding to offer before that reads zeroes. */
  hasHydrated: boolean;
  open: () => void;
  /** `dismissed` is the person turning it down. Closing after a save is not a dismissal. */
  close: (dismissed: boolean) => void;
}

/** The "pick a handle" sheet, and how often it has been turned down on this device. */
export const useHandlePromptStore = create<HandlePromptState>()(
  persist(
    (set) => ({
      isPresented: false,
      shownThisSession: false,
      dismissCount: 0,
      lastDismissedAt: null,
      hasHydrated: false,
      open: () => set({ isPresented: true, shownThisSession: true }),
      close: (dismissed) =>
        set((s) =>
          !s.isPresented
            ? s
            : dismissed
              ? { isPresented: false, dismissCount: s.dismissCount + 1, lastDismissedAt: Date.now() }
              : { isPresented: false },
        ),
    }),
    {
      name: 'lucidity-handle-prompt',
      storage: createJSONStorage(() => secureStorage),
      partialize: ({ dismissCount, lastDismissedAt }) => ({ dismissCount, lastDismissedAt }),
      // On failure too: an offer that waits for a read which never lands just never shows,
      // but the flag is also what lets a button open the sheet with honest counts.
      onRehydrateStorage: () => () => {
        useHandlePromptStore.setState({ hasHydrated: true });
      },
    },
  ),
);
