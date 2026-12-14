import { MODEL_LOADOUT_ROLES, slotsForRole, type ModelLoadouts, type ModelLoadoutOverride, type ProviderRole } from '@lucidity/shared';
import type { ProviderMove } from '@lucidity/runtime';

export type MovedJobs = Map<string, ProviderMove & { at: string }>;

/** What the computer uses AI for right now. This mirrors the executors wired in `index.ts`. */
export function providerRoles(loadouts: ModelLoadouts, moved: MovedJobs): ProviderRole[] {
  const code = loadouts.code[0]!.provider;
  return [
    { id: 'chat', label: 'Chat', provider: loadouts.chat[0]!.provider },
    { id: 'coding', label: 'Coding', provider: code },
    ...Object.entries(MODEL_LOADOUT_ROLES).map(([id, label]) => {
      const move = moved.get(id);
      return move
        ? { id, label, provider: move.to, fallback: { from: move.from, reason: move.reason, at: move.at } }
        : { id, label, provider: slotsForRole(loadouts, id as ModelLoadoutOverride)[0]!.provider };
    }),
    { id: 'automations', label: 'Automations', provider: null },
  ];
}
