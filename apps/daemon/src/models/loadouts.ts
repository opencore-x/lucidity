import {
  DEFAULT_MODEL_LOADOUTS, MODEL_LOADOUT_LIMIT, modelSlotKey,
  type DaemonConfigPatch, type ModelLoadouts, type ModelSlot,
} from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';

type BaseRole = 'chat' | 'code';

function initialSlots(config: DaemonConfig, role: BaseRole): ModelSlot[] {
  const slots = DEFAULT_MODEL_LOADOUTS[role];
  const provider = config[`${role}Provider`] ?? 'claude';
  const model = config[`${role}Model`];
  const effort = config[`${role}Effort`];
  const saved = config.modelDefaults?.[provider];
  // The old setup wizard wrote the same provider and automatic settings for both roles.
  // Explicit model/effort choices, including a provider default they used, take precedence.
  if (model === 'default' && effort === 'auto' && !saved?.model && !saved?.effort) return slots;
  return [
    { provider, selection: 'model', model: model === 'default' ? (saved?.model ?? model) : model,
      effort: effort === 'auto' ? (saved?.effort ?? effort) : effort },
    ...slots.filter(slot => slot.provider !== provider),
  ];
}

export function effectiveModelLoadouts(config: DaemonConfig): ModelLoadouts {
  return config.modelLoadouts ?? { chat: initialSlots(config, 'chat'), code: initialSlots(config, 'code') };
}

export function legacyModelFields(loadouts: ModelLoadouts) {
  const chat = loadouts.chat[0]!, code = loadouts.code[0]!;
  return {
    chatProvider: chat.provider, chatModel: chat.selection === 'family' ? 'default' : chat.model, chatEffort: chat.effort,
    codeProvider: code.provider, codeModel: code.selection === 'family' ? 'default' : code.model, codeEffort: code.effort,
  };
}

/** Older clients still edit the first slot via the provider, model and effort fields. */
export function normalizeModelLoadoutPatch(config: DaemonConfig, patch: DaemonConfigPatch): DaemonConfigPatch {
  if (patch.modelLoadouts) return { ...patch, ...legacyModelFields(patch.modelLoadouts) };
  const loadouts = { ...effectiveModelLoadouts(config) };
  let edited = false;
  for (const role of ['chat', 'code'] as const) {
    const provider = patch[`${role}Provider`];
    const model = patch[`${role}Model`];
    const effort = patch[`${role}Effort`];
    if (provider === undefined && model === undefined && effort === undefined) continue;
    const first = loadouts[role][0]!;
    const selectedProvider = provider ?? first.provider;
    const index = loadouts[role].findIndex(slot => slot.provider === selectedProvider);
    const current = loadouts[role][index];
    const next: ModelSlot = {
      provider: selectedProvider,
      selection: model !== undefined || !current ? 'model' : current.selection,
      model: model ?? current?.model ?? 'default',
      effort: effort ?? current?.effort ?? 'auto',
    };
    const key = modelSlotKey(next);
    const remaining = loadouts[role].filter((slot, i) => i !== index && modelSlotKey(slot) !== key);
    loadouts[role] = [next, ...remaining].slice(0, MODEL_LOADOUT_LIMIT);
    edited = true;
  }
  return edited ? { ...patch, modelLoadouts: loadouts, ...legacyModelFields(loadouts) } : patch;
}
