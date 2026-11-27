import type { AgentModelOption } from './schemas/harness.js';

export function findAgentModel(models: AgentModelOption[], id?: string | null) {
  return !id || id === 'default'
    ? models.find(model => model.isDefault) ?? models.find(model => model.id === 'default')
    : models.find(model => model.id === id || model.resolvedId === id);
}

export function unavailableModelMessage(id?: string | null) {
  return !id || id === 'default'
    ? 'The provider did not return a default model. Refresh models or choose an available model in settings.'
    : `The saved model "${id}" is unavailable in the current catalog. Choose automatically or select an available model in settings.`;
}
