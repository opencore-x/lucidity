import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';

const secureStorage = {
  getItem: (name: string) => SecureStore.getItemAsync(name),
  setItem: (name: string, value: string) => SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => SecureStore.deleteItemAsync(name),
};

interface PendingInviteState {
  /**
   * An invite token someone opened while signed out.
   *
   * It has to survive more than a re-render. Signing in doesn't navigate — Clerk flips
   * `isSignedIn` and `Stack.Protected` rebuilds the whole route tree underneath you, so
   * the invite screen is simply gone by the time there's an account to accept with. And
   * signing UP leaves the app entirely for an email code. Persisted, so both round trips
   * come back to the invitation instead of dropping the person on Today wondering what
   * happened to the link they were sent.
   *
   * Cleared as soon as it's been used or refused. A token left here would re-open the
   * invite screen on every launch.
   */
  token: string | null;
  setPendingInvite: (token: string) => void;
  clearPendingInvite: () => void;
}

export const usePendingInviteStore = create<PendingInviteState>()(
  persist(
    (set) => ({
      token: null,
      setPendingInvite: (token) => set({ token }),
      clearPendingInvite: () => set({ token: null }),
    }),
    {
      name: 'lucidity-pending-invite',
      storage: createJSONStorage(() => secureStorage),
    },
  ),
);
