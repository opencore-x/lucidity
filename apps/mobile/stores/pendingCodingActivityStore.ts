import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';
import type { CodingActivityTarget } from '@/lib/codingActivity/link';
export const usePendingCodingActivityStore = create<{
  target: CodingActivityTarget | null; hydrated: boolean;
  setTarget: (target: CodingActivityTarget | null) => void;
}>()(persist(set => ({ target: null, hydrated: false, setTarget: target => set({ target }) }), {
  name: 'lucidity-pending-coding-activity',
  storage: createJSONStorage(() => ({ getItem: SecureStore.getItemAsync, setItem: SecureStore.setItemAsync, removeItem: SecureStore.deleteItemAsync })),
  partialize: ({ target }) => ({ target }),
  onRehydrateStorage: () => () => usePendingCodingActivityStore.setState({ hydrated: true }),
}));
