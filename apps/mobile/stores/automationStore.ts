import { create } from 'zustand';
import * as FileSystem from 'expo-file-system/legacy';
import {
  AutomationSnapshotSchema,
  type AutomationSnapshot,
  type AutomationCommand,
} from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';
import { mergeAutomationSnapshot } from '@/lib/automationCache';

interface AutomationState {
  account: string | null;
  snapshot: AutomationSnapshot | null;
  updatedAt: string | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  activate: (account: string | null) => Promise<void>;
  refresh: (options?: { runId?: string; before?: string; jobId?: string }) => Promise<void>;
  command: (command: AutomationCommand) => Promise<AutomationSnapshot>;
}
const path = (account: string) =>
  `${FileSystem.documentDirectory}automations-${encodeURIComponent(account)}.json`;
export const useAutomationStore = create<AutomationState>((set, get) => {
  const adopt = (
    snapshot: AutomationSnapshot,
    account: string | null,
    page: 'latest' | 'detail' | 'older'
  ) => {
    if (get().account !== account) return;
    const merged = mergeAutomationSnapshot(get().snapshot, snapshot, page);
    const updatedAt = new Date().toISOString();
    set({ snapshot: merged, updatedAt, error: null });
    if (account)
      void FileSystem.writeAsStringAsync(
        path(account),
        JSON.stringify({ snapshot: merged, updatedAt })
      ).catch(() => {});
  };
  return {
    account: null,
    snapshot: null,
    updatedAt: null,
    loading: false,
    saving: false,
    error: null,
    async activate(account) {
      set({ account, snapshot: null, updatedAt: null, loading: false, saving: false, error: null });
      if (!account) return;
      try {
        const cached = JSON.parse(await FileSystem.readAsStringAsync(path(account)));
        const snapshot = AutomationSnapshotSchema.parse(cached.snapshot);
        if (get().account === account && !get().snapshot)
          set({ snapshot, updatedAt: cached.updatedAt });
      } catch {
        /* no cache for this signed-in account */
      }
    },
    async refresh(options = {}) {
      const account = get().account;
      const client = getSharedRoomClient();
      if (!client || !account) return;
      if (get().loading) return;
      set({ loading: true });
      try {
        adopt(
          await client.automations(options),
          account,
          options.runId ? 'detail' : options.before ? 'older' : 'latest'
        );
      } catch (error) {
        if (get().account === account)
          set({ error: error instanceof Error ? error.message : 'Could not refresh automations' });
      } finally {
        if (get().account === account) set({ loading: false });
      }
    },
    async command(command) {
      const account = get().account;
      const client = getSharedRoomClient();
      if (!client || !account) throw new Error('Connect your computer to change an automation');
      if (get().saving) throw new Error('Wait for the previous change to finish');
      set({ saving: true, error: null });
      try {
        const snapshot = await client.manageAutomation(command);
        adopt(snapshot, account, 'latest');
        return snapshot;
      } catch (error) {
        if (get().account === account)
          set({ error: error instanceof Error ? error.message : 'Could not save this change' });
        throw error;
      } finally {
        if (get().account === account) set({ saving: false });
      }
    },
  };
});
