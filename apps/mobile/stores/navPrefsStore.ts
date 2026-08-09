import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';

// expo-secure-store adapter for zustand's persist middleware (async getItem/setItem).
const secureStorage = {
  getItem: (name: string) => SecureStore.getItemAsync(name),
  setItem: (name: string, value: string) => SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => SecureStore.deleteItemAsync(name),
};

interface NavPrefsState {
  /**
   * Tab-bar routes the person has turned off, by expo-router segment name
   * (`(code)`, `(chat)`, …). Hidden means hidden from the BAR — every one of
   * them keeps a row in the overflow menu and a switch in Settings, so this is
   * a preference about the five slots rather than a way to remove a feature.
   *
   * Code is off by default, because most people are not here to drive a terminal —
   * assume non-developer until #411 can actually ask. Only affects a FRESH install:
   * persist restores whatever is already stored, so anyone who has run the app keeps
   * the bar they have.
   *
   * The cost of the default is discoverability, and it is real — a developer now has
   * to find the switch in Settings with nothing pointing them at it. That's the half
   * #411 is for.
   */
  hiddenTabRoutes: string[];
  toggleTab: (route: string) => void;
  isHidden: (route: string) => boolean;

  /**
   * Whether the one-time welcome has been through.
   *
   * Per DEVICE rather than per account, deliberately: what it sets is per-device
   * (which tabs are on the bar, whether notifications are allowed), so a flag that
   * lived on the user row would mean a second phone silently inherits choices made
   * on the first and never gets asked. The cost is being asked again after a
   * reinstall, which is the right way round — the questions are about this phone.
   */
  hasOnboarded: boolean;
  completeOnboarding: () => void;
}

export const useNavPrefsStore = create<NavPrefsState>()(
  persist(
    (set, get) => ({
      hiddenTabRoutes: ['(code)'],
      toggleTab: (route) =>
        set((s) => ({
          hiddenTabRoutes: s.hiddenTabRoutes.includes(route)
            ? s.hiddenTabRoutes.filter((r) => r !== route)
            : [...s.hiddenTabRoutes, route],
        })),
      isHidden: (route) => get().hiddenTabRoutes.includes(route),
      hasOnboarded: false,
      completeOnboarding: () => set({ hasOnboarded: true }),
    }),
    {
      name: 'lucidity-nav-prefs',
      storage: createJSONStorage(() => secureStorage),
    }
  )
);
