import {
  EFFORT_OPTIONS,
  sessionPreferences,
  type AgentModelOption,
  type ComputerProvider,
  type DaemonConfigView,
  type WorkspaceModelPreferences,
} from '@lucidity/shared';
import { PROVIDER_NAMES } from './providerHandoff';

type Effort = DaemonConfigView['chatEffort'];

export function findAgentModel(models: AgentModelOption[], id: string) {
  return id === 'default'
    ? (models.find((model) => model.isDefault) ?? models.find((model) => model.id === 'default'))
    : models.find((model) => model.id === id || model.resolvedId === id);
}

/** Resolve automatic selections and aliases from the catalog, without pinning a model version. */
export function agentModelName(models: AgentModelOption[], id: string): string | undefined {
  const selected = findAgentModel(models, id);
  const resolved = selected?.resolvedId
    ? models.find(
        (model) =>
          model.id !== 'default' &&
          (model.id === selected.resolvedId || model.resolvedId === selected.resolvedId)
      )
    : undefined;
  const names = [resolved?.label, selected?.label, selected?.resolvedId, id].filter(
    (name): name is string => !!name && !/^(?:(?:provider )?default|automatic)\b/i.test(name)
  );
  const name = names.find((value) => /\d/.test(value)) ?? names[0];
  return name
    ?.replace(
      /^claude-([a-z]+)-(\d+)-(\d+)(?:-\d{8})?$/i,
      (_, family: string, major: string, minor: string) =>
        `${family[0]!.toUpperCase()}${family.slice(1)} ${major}.${minor}`
    )
    .replace(/^gpt-/i, 'GPT-');
}

export function agentModelLabel(
  provider: ComputerProvider | undefined,
  models: AgentModelOption[],
  id: string | undefined,
  loading = false
): string {
  if (!provider) return 'Loading model…';
  const name = id ? agentModelName(models, id) : undefined;
  if (!name)
    return `${PROVIDER_NAMES[provider]} · ${loading ? 'Loading model…' : 'Model unavailable'}`;
  return new RegExp(`^${provider}\\b`, 'i').test(name)
    ? name
    : `${PROVIDER_NAMES[provider]} ${name}`;
}

/** Match provider routing, including conversations retained after a global provider switch. */
export function composerModelPreferences(
  config: Pick<DaemonConfigView, `${'chat' | 'code'}${'Provider' | 'Model' | 'Effort'}`> | null,
  role: 'chat' | 'code',
  provider?: ComputerProvider,
  resume?: string,
  scoped?: WorkspaceModelPreferences | null
) {
  const session = sessionPreferences(resume);
  const configuredProvider = config ? (config[`${role}Provider`] ?? 'claude') : undefined;
  const activeProvider = provider ?? session?.provider ?? configuredProvider;
  const retained = session?.provider === activeProvider ? session : undefined;
  const sameProvider = configuredProvider === activeProvider;
  const overrides = scoped?.provider === activeProvider ? scoped : undefined;
  const model = overrides?.model ?? (sameProvider ? config?.[`${role}Model`] : undefined);
  const effort = overrides?.effort ?? (sameProvider ? config?.[`${role}Effort`] : undefined);
  return {
    provider: activeProvider,
    model: model && model !== 'default' ? model : (retained?.model ?? model ?? 'default'),
    effort: effort && effort !== 'auto' ? effort : (retained?.effort ?? effort ?? 'auto'),
  };
}

/** Always retain a saved explicit ID, even when it leaves the provider's catalog. */
export function agentModelChoices(
  models: AgentModelOption[],
  current?: string
): AgentModelOption[] {
  const recommended = findAgentModel(models, 'default');
  const automaticName = agentModelName(models, 'default');
  const choices: AgentModelOption[] = [
    {
      ...recommended,
      id: 'default',
      label: automaticName ? `${automaticName} · Automatic` : 'Choose automatically',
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
    ...models.filter((model) => model.id !== 'default').map((model) => ({
      ...model, label: agentModelName(models, model.id) ?? model.label,
    })),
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

/** Map a touch to the nearest supported stop, accounting for the thumb at either end. */
export function effortStopAt(x: number, width: number, thumb: number, last: number) {
  if (width <= thumb) return 0;
  return Math.max(0, Math.min(last, Math.round((x - thumb / 2) * last / (width - thumb))));
}

export function agentModelDescription(model: AgentModelOption, models: AgentModelOption[]) {
  const parts = [model.isDefault ? 'Recommended' : '', model.description];
  if (model.upgrade)
    parts.push(
      `Suggested upgrade: ${findAgentModel(models, model.upgrade)?.label ?? model.upgrade}`
    );
  return parts.filter(Boolean).join(' · ');
}
