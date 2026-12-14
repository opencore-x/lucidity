import { z } from 'zod';
import { EFFORT_LEVELS } from './constants.js';
import type { AgentModelOption } from './schemas/harness.js';

export const MODEL_LOADOUT_LIMIT = 8;
const ModelSlotSchema = z.object({
  provider: z.enum(['claude', 'codex']),
  model: z.string().trim().min(1).max(200),
  selection: z.enum(['model', 'family']),
  effort: z.enum(EFFORT_LEVELS),
}).refine(slot => slot.provider !== 'claude' || slot.effort !== 'ultra', 'Ultra effort requires Codex.');

export const modelSlotKey = (slot: ModelSlot) => `${slot.provider}:${slot.selection}:${slot.model}`;
const SlotsSchema = z.array(ModelSlotSchema).min(1).max(MODEL_LOADOUT_LIMIT)
  .refine(slots => new Set(slots.map(modelSlotKey)).size === slots.length, 'Each model can appear once in a loadout.');
export const ModelLoadoutsSchema = z.object({
  chat: SlotsSchema,
  code: SlotsSchema,
  voice: SlotsSchema.optional(),
  briefing: SlotsSchema.optional(),
  'weekly-review': SlotsSchema.optional(),
  'day-plan': SlotsSchema.optional(),
  extraction: SlotsSchema.optional(),
  'voice-review': SlotsSchema.optional(),
  'fastmode-review': SlotsSchema.optional(),
  goals: SlotsSchema.optional(),
});

export type ModelSlot = z.infer<typeof ModelSlotSchema>;
export type ModelLoadouts = z.infer<typeof ModelLoadoutsSchema>;
export type ModelLoadoutRole = keyof ModelLoadouts;
export type ModelLoadoutOverride = Exclude<ModelLoadoutRole, 'chat' | 'code'>;

export const MODEL_LOADOUT_ROLES = {
  voice: 'Voice',
  briefing: 'Daily briefing',
  'weekly-review': 'Weekly review',
  'day-plan': 'Day planning',
  extraction: 'Journal extraction',
  'voice-review': 'Voice task review',
  'fastmode-review': 'Fast AI review',
  goals: 'Goals',
} satisfies Record<ModelLoadoutOverride, string>;

export const DEFAULT_MODEL_LOADOUTS: ModelLoadouts = {
  chat: [
    { provider: 'claude', selection: 'family', model: 'haiku', effort: 'medium' },
    { provider: 'codex', selection: 'family', model: 'luna', effort: 'medium' },
  ],
  code: [
    { provider: 'codex', selection: 'family', model: 'sol', effort: 'high' },
    { provider: 'claude', selection: 'family', model: 'sonnet', effort: 'high' },
  ],
};

export function loadoutBaseRole(role: ModelLoadoutRole): 'chat' | 'code' {
  return role === 'chat' || role === 'voice' || role === 'extraction' ? 'chat' : 'code';
}

export function slotsForRole(loadouts: ModelLoadouts, role: ModelLoadoutRole): ModelSlot[] {
  return loadouts[role] ?? loadouts[loadoutBaseRole(role)];
}

export function modelFamily(label: string): { family: string; version: number[] } | undefined {
  const words = label.replace(/^gpt[-\s]*/i, '').split(/[\s-]+/).filter(Boolean);
  const at = words.findIndex(word => /^v?\d+(\.\d+)*$/.test(word));
  if (at < 0) return undefined;
  const family = words.filter((_, index) => index !== at).join(' ').toLowerCase().replace(/\s*\(.*\)$/, '');
  return family ? { family, version: words[at]!.replace(/^v/, '').split('.').map(Number) } : undefined;
}

function compareVersions(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/** Among equal versions, prefer the shorter alias. */
export function latestInFamily(models: AgentModelOption[], family: string) {
  let best: { model: AgentModelOption; version: number[] } | undefined;
  for (const model of models) {
    if (model.id === 'default') continue;
    const parsed = modelFamily(model.label);
    if (parsed?.family !== family) continue;
    const order = best ? compareVersions(parsed.version, best.version) || best.model.id.length - model.id.length : 1;
    if (order > 0) best = { model, version: parsed.version };
  }
  return best?.model;
}
