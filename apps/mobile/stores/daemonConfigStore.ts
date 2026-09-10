import * as FileSystem from 'expo-file-system/legacy';
import { DaemonConfigViewSchema } from '@lucidity/shared';
import { effortForModel } from '@/lib/agentModels';
import { create } from 'zustand';
import { Alert } from 'react-native';
import type { AgentModelOption, DaemonConfigView, DaemonConfigPatch } from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';

type Effort = DaemonConfigView['chatEffort'];

/** Which model/effort pair a control edits: `chat` = Ask Lucid + voice (latency-tuned),
 *  `code` = repo coding turns (depth-tuned). Both live on the same daemon config. */
export type ModelRole = 'chat' | 'code';

const MODEL_KEY = { chat: 'chatModel', code: 'codeModel' } as const;
const EFFORT_KEY = { chat: 'chatEffort', code: 'codeEffort' } as const;

/** Read the model alias for a role off a config view. */
export function roleModel(config: DaemonConfigView, role: ModelRole): string {
  return config[MODEL_KEY[role]];
}
/** Read the effort level for a role off a config view. */
export function roleEffort(config: DaemonConfigView, role: ModelRole): Effort {
  return config[EFFORT_KEY[role]];
}

/**
 * Account-scoped cache of the computer's redacted config, shared by the model pill and
 * settings. Cached choices remain visible offline; readiness always comes from live presence.
 * Changes go through the shared room client and require a writable, compatible computer.
 *
 * Model/effort are edited per role (`chat` vs `code`), and both are LIVE daemon fields (no
 * restart). Settings owns the restart-wired fields; it calls `applyServerConfig` on its own
 * replies so this cache (and the pill) reflect those edits too.
 */
interface DaemonConfigState {
  account: string | null;
  activate: (account: string) => Promise<void>;
  config: DaemonConfigView | null;
  hydrated: boolean;
  /** Fetch the daemon's config into the cache. No-op if the socket isn't up yet; on failure
   *  (daemon offline) leaves `hydrated` false so the pill shows its placeholder. */
  hydrate: () => void;
  /** Adopt a config the caller just received (getConfig/setConfig reply) as the new truth. */
  applyServerConfig: (config: DaemonConfigView) => void;
  /** Change a role's model live (no restart). Optimistic; reverts + alerts on failure. */
  setModel: (role: ModelRole, model: string, option?: AgentModelOption) => void;
  setProvider: (role: ModelRole, provider: 'claude' | 'codex') => void;
  /** Change a role's effort live (no restart). Optimistic; reverts + alerts on failure. */
  setEffort: (role: ModelRole, effort: Effort) => void;
}

const configPath = (account: string) =>
  `${FileSystem.documentDirectory}computer-config-${encodeURIComponent(account)}.json`;

export const useDaemonConfigStore = create<DaemonConfigState>((set, get) => ({
  account: null,
  config: null,
  hydrated: false,
  async activate(account) {
    set({ account, config: null, hydrated: false });
    try {
      const config = DaemonConfigViewSchema.parse(
        JSON.parse(await FileSystem.readAsStringAsync(configPath(account)))
      );
      if (get().account === account && !get().hydrated) set({ config });
    } catch {
      /* no cached preferences */
    }
  },

  hydrate: () => {
    const client = getSharedRoomClient();
    if (!client) return;
    const account = get().account;
    client.getConfig((config) => {
      if (get().account === account) get().applyServerConfig(config);
    });
  },

  applyServerConfig: (config) => {
    set({ config, hydrated: true });
    const account = get().account;
    if (account)
      void FileSystem.writeAsStringAsync(configPath(account), JSON.stringify(config)).catch(
        () => {}
      );
  },

  setProvider: (role, provider) => {
    const previous = get().config;
    const client = getSharedRoomClient();
    if (!previous || !client || (previous[`${role}Provider`] ?? 'claude') === provider) return;
    const patch: DaemonConfigPatch = {
      [`${role}Provider`]: provider,
      [MODEL_KEY[role]]: 'default',
      [EFFORT_KEY[role]]: 'auto',
    };
    const account = get().account;
    client.setConfig(
      patch,
      false,
      (config) => {
        if (get().account === account) get().applyServerConfig(config);
      },
      (message) => {
        if (get().account === account) Alert.alert("Couldn't update provider", message);
      }
    );
  },

  setModel: (role, model, option) => {
    const prev = get().config;
    const key = MODEL_KEY[role];
    if (!prev || prev[key] === model) return;
    const client = getSharedRoomClient();
    if (!client) return;
    const nextEffort = effortForModel(option, prev[EFFORT_KEY[role]]);
    const patch: DaemonConfigPatch = { [key]: model, [EFFORT_KEY[role]]: nextEffort };
    set({ config: { ...prev, [key]: model, [EFFORT_KEY[role]]: nextEffort } }); // optimistic
    const account = get().account;
    client.setConfig(
      patch,
      false,
      (config) => {
        if (get().account === account) get().applyServerConfig(config);
      },
      (msg) => {
        if (get().account !== account) return;
        set({ config: prev }); // revert
        Alert.alert("Couldn't update Lucid", msg);
      }
    );
  },

  setEffort: (role, effort) => {
    const prev = get().config;
    const key = EFFORT_KEY[role];
    if (!prev || prev[key] === effort) return;
    const client = getSharedRoomClient();
    if (!client) return;
    const patch: DaemonConfigPatch = { [key]: effort };
    set({ config: { ...prev, [key]: effort } }); // optimistic
    const account = get().account;
    client.setConfig(
      patch,
      false,
      (config) => {
        if (get().account === account) get().applyServerConfig(config);
      },
      (msg) => {
        if (get().account !== account) return;
        set({ config: prev }); // revert
        Alert.alert("Couldn't update Lucid", msg);
      }
    );
  },
}));
