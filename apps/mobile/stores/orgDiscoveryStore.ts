import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';

// expo-secure-store adapter for zustand's persist middleware (async getItem/setItem).
const secureStorage = {
  getItem: (name: string) => SecureStore.getItemAsync(name),
  setItem: (name: string, value: string) => SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => SecureStore.deleteItemAsync(name),
};

interface OrgDiscoveryState {
  // Organizations whose Projects banner has been waved away, by id. Persisted:
  // a prompt that comes back on every launch is the definition of nagging, and
  // Settings → Organizations still lists them for anyone who changes their mind.
  dismissedOrgIds: string[];
  dismiss: (id: string) => void;
}

export const useOrgDiscoveryStore = create<OrgDiscoveryState>()(
  persist(
    (set) => ({
      dismissedOrgIds: [],
      dismiss: (id) =>
        set((s) =>
          s.dismissedOrgIds.includes(id)
            ? s
            : { dismissedOrgIds: [...s.dismissedOrgIds, id] }
        ),
    }),
    {
      name: 'lucidity-org-discovery',
      storage: createJSONStorage(() => secureStorage),
    }
  )
);
