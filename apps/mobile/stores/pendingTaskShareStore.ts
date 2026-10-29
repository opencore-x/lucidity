import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';
import type { TaskShareTarget } from '@lucidity/shared';

type State = {
  target: TaskShareTarget | null;
  hasHydrated: boolean;
  setTarget: (target: TaskShareTarget | null) => void;
};

export const usePendingTaskShareStore = create<State>()(persist(
  (set) => ({ target: null, hasHydrated: false, setTarget: (target) => set({ target }) }),
  {
    name: 'lucidity-pending-task-share',
    storage: createJSONStorage(() => ({
      getItem: SecureStore.getItemAsync,
      setItem: SecureStore.setItemAsync,
      removeItem: SecureStore.deleteItemAsync,
    })),
    partialize: ({ target }) => ({ target }),
    onRehydrateStorage: () => () => usePendingTaskShareStore.setState({ hasHydrated: true }),
  },
));
