import { EFFORT_OPTIONS, type AgentModelOption, type DaemonConfigView } from '@lucidity/shared';

type Effort = DaemonConfigView['chatEffort'];

export function findAgentModel(models: AgentModelOption[], id: string) {
  return id === 'default'
    ? models.find((model) => model.isDefault)
    : models.find((model) => model.id === id || model.resolvedId === id);
}

/** Always retain a saved explicit ID, even when it leaves the provider's catalog. */
export function agentModelChoices(
  models: AgentModelOption[],
  current?: string
): AgentModelOption[] {
  const recommended = findAgentModel(models, 'default');
  const choices: AgentModelOption[] = [
    {
      ...recommended,
      id: 'default',
      label: 'Provider default',
      isDefault: false,
      description:
        recommended?.id === 'default'
          ? recommended.description
          : recommended
            ? `Currently ${recommended.label}`
            : 'Let the provider choose its default model',
      efforts: recommended?.efforts ?? [],
      defaultEffort: recommended?.defaultEffort,
    },
    ...models.filter((model) => model.id !== 'default'),
  ];
  if (current && !choices.some((model) => model.id === current)) {
    const resolved = findAgentModel(models, current);
    choices.push({
      ...resolved,
      id: current,
      label: current,
      efforts: resolved?.efforts ?? [],
      description: resolved ? resolved.label : 'Saved selection · not in the available catalog',
    });
  }
  return choices;
}

/** Keep valid user preferences; otherwise take the provider recommendation or its own default. */
export function effortForModel(model: AgentModelOption | undefined, previous: Effort): Effort {
  if (previous === 'auto') return 'auto';
  if (model?.efforts.includes(previous)) return previous;
  const recommended = EFFORT_OPTIONS.find(
    (option) => option.value === model?.defaultEffort && model.efforts.includes(option.value)
  );
  return recommended?.value ?? 'auto';
}

export function agentEffortChoices(model: AgentModelOption | undefined, current?: string) {
  return EFFORT_OPTIONS.filter(
    (option) =>
      option.value === 'auto' || option.value === current || model?.efforts.includes(option.value)
  );
}

export function agentModelDescription(model: AgentModelOption, models: AgentModelOption[]) {
  const parts = [model.isDefault ? 'Recommended' : '', model.description];
  if (model.upgrade)
    parts.push(
      `Suggested upgrade: ${findAgentModel(models, model.upgrade)?.label ?? model.upgrade}`
    );
  return parts.filter(Boolean).join(' · ');
}
