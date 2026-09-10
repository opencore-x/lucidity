import { create } from 'zustand';
import * as FileSystem from 'expo-file-system/legacy';
import {
  ComputerSchema,
  computerAvailability,
  type ComputerPresence,
  type ComputerProvider,
} from '@lucidity/shared';
import type { RoomStatus } from '@/lib/roomClient';

interface ComputerState {
  account: string | null;
  presence: ComputerPresence | null;
  status: RoomStatus;
  activate: (account: string) => Promise<void>;
  receive: (account: string, presence: ComputerPresence) => void;
  connection: (account: string, status: RoomStatus) => void;
}
const pathFor = (account: string) =>
  `${FileSystem.documentDirectory}computer-${encodeURIComponent(account)}.json`;
export const useComputerStore = create<ComputerState>((set, get) => ({
  account: null,
  presence: null,
  status: 'idle',
  async activate(account) {
    set({ account, presence: null, status: 'idle' });
    try {
      const computer = ComputerSchema.parse(
        JSON.parse(await FileSystem.readAsStringAsync(pathFor(account)))
      );
      const current = get().presence;
      // The initial relay frame can beat the disk read and omit identity. Preserve
      // the cached pairing in that case, but never replace verified null/new identity.
      if (get().account === account && current?.computer === undefined)
        set({
          presence: {
            type: 'presence',
            daemonConnected: false,
            runtime: null,
            ...current,
            computer,
          },
        });
    } catch {
      /* no verified cached pairing */
    }
  },
  receive(account, presence) {
    if (get().account !== account) return;
    const computer = presence.computer === undefined ? get().presence?.computer : presence.computer;
    set({ presence: { ...presence, computer } });
    if (computer)
      void FileSystem.writeAsStringAsync(pathFor(account), JSON.stringify(computer)).catch(
        () => {}
      );
    else if (computer === null)
      void FileSystem.deleteAsync(pathFor(account), { idempotent: true }).catch(() => {});
  },
  connection(account, status) {
    if (get().account === account) set({ status });
  },
}));
export function useComputerAvailability(feature = 'ask', provider?: ComputerProvider) {
  const presence = useComputerStore((s) => s.presence);
  const status = useComputerStore((s) => s.status);
  return computerAvailability(
    presence,
    status === 'open' ? 'online' : status === 'idle' ? 'checking' : 'offline',
    feature,
    provider
  );
}
