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

  /**
   * The same, for an organization's reusable join link. Kept apart because the two
   * tokens open different screens and are accepted by different routes.
   */
  joinToken: string | null;
  setPendingJoin: (token: string) => void;
  clearPendingJoin: () => void;

  /**
   * Whether the token has actually come back from SecureStore yet.
   *
   * Same guard, and same reason, as `hasHydrated` in `stores/navPrefsStore.ts` — keep the two in
   * step. `persist` over an async storage rehydrates a tick or two AFTER the first render, so
   * until this flips `token` reads `null` for everybody.
   *
   * This store fails the opposite way round to the onboarding one, which is why it looked
   * harmless: the default is `null`, so a stale read *misses* a pending invite rather than acting
   * on one that isn't there. Someone opens an invite link while signed out, signs in, and the
   * redirect in `app/(tabs)/_layout.tsx` never fires — they land on the tabs wondering what
   * happened to the link they were sent, which is the exact failure this store exists to prevent.
   * The token survives, so a later mount would still catch it, but nothing guarantees there is one.
   */
  hasHydrated: boolean;
}

export const usePendingInviteStore = create<PendingInviteState>()(
  persist(
    (set) => ({
      token: null,
      setPendingInvite: (token) => set({ token }),
      clearPendingInvite: () => set({ token: null }),
      joinToken: null,
      setPendingJoin: (joinToken) => set({ joinToken }),
      clearPendingJoin: () => set({ joinToken: null }),
      hasHydrated: false,
    }),
    {
      name: 'lucidity-pending-invite',
      storage: createJSONStorage(() => secureStorage),
      // Describes this launch, not the invitation. Left in the persisted set it would be restored
      // as `true` before it was true, which is the bug rather than the fix.
      partialize: ({ token, joinToken }) => ({ token, joinToken }),
      // Fires on failure as well as success — a guard waiting on a rehydrate that never lands is
      // an app that never gets past the splash screen.
      onRehydrateStorage: () => () => {
        usePendingInviteStore.setState({ hasHydrated: true });
      },
    }
  )
);
