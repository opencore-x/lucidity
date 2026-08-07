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
   * Empty by default: a fresh install looks exactly like it always has, and the
   * bar only changes for someone who asked it to.
   */
  hiddenTabRoutes: string[];
  toggleTab: (route: string) => void;
  isHidden: (route: string) => boolean;
}

export const useNavPrefsStore = create<NavPrefsState>()(
  persist(
    (set, get) => ({
      hiddenTabRoutes: [],
      toggleTab: (route) =>
        set((s) => ({
          hiddenTabRoutes: s.hiddenTabRoutes.includes(route)
            ? s.hiddenTabRoutes.filter((r) => r !== route)
            : [...s.hiddenTabRoutes, route],
        })),
      isHidden: (route) => get().hiddenTabRoutes.includes(route),
    }),
    {
      name: 'lucidity-nav-prefs',
      storage: createJSONStorage(() => secureStorage),
    }
  )
);
