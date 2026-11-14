import { WorkspaceModelPreferencesSchema, type AgentExecutionSettings, type AgentInitialSettings, type AgentModelOption } from '@lucidity/shared';

/** Validate against the provider's live catalog, never guessed model names. */
export function validateAgentSettings(settings: AgentExecutionSettings, models: AgentModelOption[]) {
  const model = !settings.model || settings.model === 'default'
    ? models.find(model => model.isDefault) : models.find(model => model.id === settings.model || model.resolvedId === settings.model);
  if (!model) throw new Error('The selected model is unavailable. Read list_agent_models and select a supported model.');
  if (settings.effort && settings.effort !== 'auto' && !model.efforts.includes(settings.effort))
    throw new Error('The selected effort is not supported by this model. Read list_agent_models.');
  return WorkspaceModelPreferencesSchema.parse({ provider: settings.provider,
    model: settings.model && settings.model !== 'default' ? settings.model : model.id, effort: settings.effort ?? 'auto' });
}

export function initialAgentSettings(requested: AgentInitialSettings, defaults: AgentExecutionSettings, models: AgentModelOption[]): AgentExecutionSettings {
  if (defaults.provider !== requested.provider) throw new Error('The selected provider could not be resolved.');
  const settings = { ...defaults, model: requested.model ?? defaults.model, effort: requested.effort ?? defaults.effort,
    provenance: { provider: 'request-override', model: requested.model === undefined ? defaults.provenance.model : 'request-override',
      effort: requested.effort === undefined ? defaults.provenance.effort : 'request-override' } };
  const validated = validateAgentSettings(settings, models);
  return { ...settings, model: validated.model, effort: validated.effort,
    provenance: { ...settings.provenance, model: !settings.model || settings.model === 'default' ? 'provider-catalog-default' : settings.provenance.model } };
}
