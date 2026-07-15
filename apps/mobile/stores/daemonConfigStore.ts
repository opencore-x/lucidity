import { create } from 'zustand';
import { Alert } from 'react-native';
import type { DaemonConfigView } from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';

type Effort = NonNullable<DaemonConfigView['effort']>;

/**
 * The single in-memory cache of the Lucid daemon's config (its `model`/`effort` and the
 * rest), shared by the composer's model pill (inside LucidProvider) and the Daemon Settings
 * screen (outside it) so both stay in lock-step. Not persisted — it's server truth living on
 * the Mac; the store just mirrors the last-known value and writes changes back over the room
 * socket via the provider-published shared client (`getSharedRoomClient`).
 *
 * Only model/effort are edited here — both are LIVE daemon fields (no restart). Settings owns
 * the restart-wired fields; it calls `applyServerConfig` on its own replies so this cache (and
 * the pill) reflect those edits too.
 */
interface DaemonConfigState {
  config: DaemonConfigView | null;
  hydrated: boolean;
  /** Fetch the daemon's config into the cache. No-op if the socket isn't up yet; on failure
   *  (daemon offline) leaves `hydrated` false so the pill shows its placeholder. */
  hydrate: () => void;
  /** Adopt a config the caller just received (getConfig/setConfig reply) as the new truth. */
  applyServerConfig: (config: DaemonConfigView) => void;
  /** Change the model live (no restart). Optimistic; reverts + alerts on failure. */
  setModel: (model: string) => void;
  /** Change the effort live (no restart). Optimistic; reverts + alerts on failure. */
  setEffort: (effort: Effort) => void;
}

export const useDaemonConfigStore = create<DaemonConfigState>((set, get) => ({
  config: null,
  hydrated: false,

  hydrate: () => {
    const client = getSharedRoomClient();
    if (!client) return;
    client.getConfig((config) => set({ config, hydrated: true }));
  },

  applyServerConfig: (config) => set({ config, hydrated: true }),

  setModel: (model) => {
    const prev = get().config;
    if (!prev || prev.model === model) return;
    const client = getSharedRoomClient();
    if (!client) return;
    set({ config: { ...prev, model } }); // optimistic
    client.setConfig(
      { model },
      false,
      (config) => set({ config, hydrated: true }),
      (msg) => {
        set({ config: prev }); // revert
        Alert.alert("Couldn't update Lucid", msg);
      }
    );
  },

  setEffort: (effort) => {
    const prev = get().config;
    if (!prev || prev.effort === effort) return;
    const client = getSharedRoomClient();
    if (!client) return;
    set({ config: { ...prev, effort } }); // optimistic
    client.setConfig(
      { effort },
      false,
      (config) => set({ config, hydrated: true }),
      (msg) => {
        set({ config: prev }); // revert
        Alert.alert("Couldn't update Lucid", msg);
      }
    );
  },
}));
