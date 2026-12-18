import { latestInFamily, type AgentModelOption } from '@lucidity/shared';
export { latestInFamily, modelFamily } from '@lucidity/shared';

export type Provider = 'claude' | 'codex';

/** What the user chose in Settings for a provider. Both parts are optional; 'default' and 'auto' mean unset. */
export interface SavedModelDefault { model?: string; effort?: string }

/** The newest model of this family is the default unless the user chose another. */
export const DEFAULT_FAMILY: Record<Provider, string> = { claude: 'sonnet', codex: 'sol' };
export const DEFAULT_EFFORT = 'high';

const unset = (value?: string) => !value || value === 'default' || value === 'auto' ? undefined : value;

export interface ResolvedModelDefault {
  model: AgentModelOption;
  effort?: string;
  /** 'saved' when Settings chose the model or effort, 'latest' when it was computed from the catalog. */
  source: 'saved' | 'latest';
}

/** The user's saved choice when the catalog still has it, otherwise the latest model of the provider's default family. */
export function resolveModelDefault(provider: Provider, models: AgentModelOption[], saved: SavedModelDefault = {}): ResolvedModelDefault | undefined {
  const savedModel = unset(saved.model);
  const chosen = savedModel ? models.find(model => model.id === savedModel || model.resolvedId === savedModel) : undefined;
  const model = chosen ?? latestInFamily(models, DEFAULT_FAMILY[provider]);
  if (!model) return undefined;
  const savedEffort = unset(saved.effort);
  const supports = (effort?: string) => !!effort && model.efforts.includes(effort);
  const effort = supports(savedEffort) ? savedEffort : supports(DEFAULT_EFFORT) ? DEFAULT_EFFORT : undefined;
  return { model, ...(effort ? { effort } : {}), source: chosen || supports(savedEffort) ? 'saved' : 'latest' };
}

/** The catalog as every reader should see it: isDefault and defaultEffort follow the user's default, not the provider's recommendation. */
export function applyModelDefault(provider: Provider, models: AgentModelOption[], saved?: SavedModelDefault): AgentModelOption[] {
  const resolved = resolveModelDefault(provider, models, saved);
  if (!resolved) return models;
  return models.map(model => {
    if (model.id === 'default') // The provider's own "Default (recommended)" entry now stands for ours.
      return { ...model, label: `Default (${resolved.model.label})`, resolvedId: resolved.model.resolvedId ?? resolved.model.id,
        efforts: resolved.model.efforts, supportsFastMode: resolved.model.supportsFastMode, isDefault: false };
    if (model.id !== resolved.model.id) return { ...model, isDefault: false };
    return { ...model, isDefault: true, defaultSource: resolved.source, ...(resolved.effort ? { defaultEffort: resolved.effort } : {}) };
  });
}

/** The user's saved default for a provider: the explicit per-provider setting, else the code model and effort when this is the code provider. */
export function savedModelDefault(config: { modelDefaults?: Partial<Record<Provider, SavedModelDefault>>; modelLoadouts?: unknown; codeProvider?: Provider; codeModel: string; codeEffort: string },
  provider: Provider): SavedModelDefault {
  const explicit = config.modelDefaults?.[provider];
  const legacy = !config.modelLoadouts && (config.codeProvider ?? 'claude') === provider ? { model: config.codeModel, effort: config.codeEffort } : {};
  return { model: explicit?.model ?? legacy.model, effort: explicit?.effort ?? legacy.effort };
}
