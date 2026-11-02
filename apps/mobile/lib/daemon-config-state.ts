import type { StateCreator } from 'zustand/vanilla';
import {
  DaemonConfigViewSchema,
  type AgentModelOption,
  type DaemonConfigView,
  type DaemonConfigPatch,
} from '@lucidity/shared';
import { effortForModel } from './agentModels';
import type { LucidRoomClient } from './roomClient';

type Effort = DaemonConfigView['chatEffort'];
export type ModelRole = 'chat' | 'code';
const MODEL_KEY = { chat: 'chatModel', code: 'codeModel' } as const;
const EFFORT_KEY = { chat: 'chatEffort', code: 'codeEffort' } as const;
export const roleModel = (config: DaemonConfigView, role: ModelRole) => config[MODEL_KEY[role]];
export const roleEffort = (config: DaemonConfigView, role: ModelRole) => config[EFFORT_KEY[role]];

export interface DaemonConfigState {
  account: string | null;
  config: DaemonConfigView | null;
  hydrated: boolean;
  saving: boolean;
  activate: (account: string) => Promise<void>;
  hydrate: () => void;
  applyServerConfig: (config: DaemonConfigView) => void;
  setModel: (role: ModelRole, model: string, option?: AgentModelOption) => void;
  setProvider: (role: ModelRole, provider: 'claude' | 'codex') => void;
  setEffort: (role: ModelRole, effort: Effort) => void;
  setBackgroundFallback: (enabled: boolean) => void;
}

/** Confirm one edit at a time. A stale read or previous account's reply cannot
 * replace a newer choice; failed writes leave the last confirmed selection intact. */
export function daemonConfigState(deps: {
  client: () => Pick<LucidRoomClient, 'getConfig' | 'setConfig'> | null;
  load: (account: string) => Promise<string>;
  save: (account: string, value: string) => Promise<void>;
  notify: (message: string) => void;
}): StateCreator<DaemonConfigState> {
  return (set, get) => {
    let revision = 0;
    let cacheWrites = Promise.resolve();
    const accept = (config: DaemonConfigView) => {
      revision++;
      set({ config, hydrated: true, saving: false });
      const account = get().account;
      if (account)
        cacheWrites = cacheWrites
          .catch(() => {})
          .then(() => deps.save(account, JSON.stringify(config)))
          .catch(() => {});
    };
    const update = (patch: DaemonConfigPatch) => {
      if (!get().config || get().saving) return;
      const client = deps.client();
      if (!client) {
        deps.notify('Connect your computer to change model settings.');
        return;
      }
      const ticket = ++revision;
      set({ saving: true });
      const fail = (message: string) => {
        if (revision !== ticket) return;
        set({ saving: false });
        deps.notify(message);
      };
      try {
        client.setConfig(
          patch,
          false,
          (config) => {
            if (revision === ticket) accept(config);
          },
          fail
        );
      } catch (error) {
        fail(error instanceof Error ? error.message : 'Could not save model settings.');
      }
    };
    return {
      account: null,
      config: null,
      hydrated: false,
      saving: false,
      async activate(account) {
        const ticket = ++revision;
        set({ account, config: null, hydrated: false, saving: false });
        try {
          const config = DaemonConfigViewSchema.parse(JSON.parse(await deps.load(account)));
          if (revision === ticket) set({ config });
        } catch {
          /* no cached preferences */
        }
      },
      hydrate() {
        const ticket = revision;
        deps.client()?.getConfig((config) => {
          if (revision === ticket && !get().saving) accept(config);
        });
      },
      applyServerConfig(config) {
        if (!get().saving) accept(config);
      },
      setProvider(role, provider) {
        const config = get().config;
        if (!config || (config[`${role}Provider`] ?? 'claude') === provider) return;
        update({
          [`${role}Provider`]: provider,
          [MODEL_KEY[role]]: 'default',
          [EFFORT_KEY[role]]: 'auto',
        });
      },
      setModel(role, model, option) {
        const config = get().config;
        if (!config || roleModel(config, role) === model) return;
        update({
          [MODEL_KEY[role]]: model,
          [EFFORT_KEY[role]]: effortForModel(option, roleEffort(config, role)),
        });
      },
      setBackgroundFallback(enabled) {
        if (get().config?.backgroundFallback !== enabled) update({ backgroundFallback: enabled });
      },
      setEffort(role, effort) {
        const config = get().config;
        if (config && roleEffort(config, role) !== effort) update({ [EFFORT_KEY[role]]: effort });
      },
    };
  };
}
