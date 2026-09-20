import * as React from 'react';
import { Alert, Switch, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AutomationInputSchema,
  AUTOMATION_TEMPLATES,
  AUTOMATION_SOURCE_LABELS,
  type AutomationInput,
  type AutomationSource,
  type AutomationTemplateId,
} from '@lucidity/shared';
import { getSharedRoomClient, type RepoRow } from '@/lib/roomClient';
import { useAutomationStore } from '@/stores/automationStore';
import { useComputerAvailability } from '@/stores/computerStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import {
  Action,
  Copy,
  Field,
  Page,
  Panel,
  row,
  ScheduleFields,
  scheduleLabel,
  jobRoute,
  runRoute,
} from './controls';

function startingInput(
  template: AutomationTemplateId,
  provider: 'claude' | 'codex',
  timezone: string
): AutomationInput {
  const selected = AUTOMATION_TEMPLATES.find((entry) => entry.id === template)!;
  const common = {
    name: template === 'custom' ? '' : selected.name,
    brief: selected.brief,
    provider,
    model: 'default',
    timeoutMinutes: 10,
    maxToolCalls: 40,
    enabled: false,
    catchUp: 'skip' as const,
    schedule: {
      frequency: 'manual' as const,
      time: '10:00',
      dayOfWeek: 0,
      everyHours: 4,
      timezone,
    },
  };
  return template === 'ui-designer'
    ? {
        ...common,
        workflow: 'ui-designer',
        figmaUrl: '',
        maxDirections: 3,
        timeoutMinutes: 15,
        maxToolCalls: 60,
      }
    : {
        ...common,
        workflow: 'agent',
        template,
        sources: [...selected.sources],
        reviewRequired: true,
      };
}

export default function AutomationCreateScreen() {
  const { jobId } = useLocalSearchParams<{ jobId?: string }>();
  const router = useRouter();
  const state = useAutomationStore();
  const available = useComputerAvailability('automation');
  const config = useDaemonConfigStore((state) => state.config);
  const job = state.snapshot?.jobs.find((job) => job.id === jobId);
  const [draft, setDraft] = React.useState<AutomationInput | null>(null);
  const value = draft ?? job?.input ?? null;
  const setValue: React.Dispatch<React.SetStateAction<AutomationInput | null>> = (update) =>
    setDraft(typeof update === 'function' ? update(value) : update);

  const [reviewing, setReviewing] = React.useState(false);
  const [advanced, setAdvanced] = React.useState(false);
  const [repos, setRepos] = React.useState<RepoRow[]>([]);
  const [savedId, setSavedId] = React.useState<string>();
  const disabled = !available.canSend || state.saving;
  React.useEffect(() => {
    if (!available.canSend) return;
    let active = true;
    getSharedRoomClient()?.listRepos((reply) => {
      if (!active) return;
      setRepos(reply);
    });
    return () => {
      active = false;
    };
  }, [available.canSend]);
  const patch = (change: Partial<AutomationInput>) =>
    setValue((current) => (current ? ({ ...current, ...change } as AutomationInput) : current));
  const validate = () => {
    const parsed = AutomationInputSchema.safeParse(value);
    if (!parsed.success) {
      Alert.alert(
        'Check automation settings',
        parsed.error.issues
          .map((issue) => `${issue.path.join('.') || 'Settings'}: ${issue.message}`)
          .join('\n')
      );
      return null;
    }
    return parsed.data;
  };
  const save = async (trial: boolean) => {
    const input = validate();
    if (!input) return;
    let id = savedId;
    try {
      if (!id) {
        const result = await state.command({
          action: 'save',
          jobId,
          input: {
            ...input,
            enabled: jobId ? input.enabled && input.schedule.frequency !== 'manual' : false,
          },
        });
        id = result.jobId!;
        setSavedId(id);
      }
      if (trial) {
        const result = await state.command({
          action: 'run',
          jobId: id,
          stage: input.workflow === 'agent' ? 'agent' : 'taste',
        });
        router.replace(runRoute(result.runId!));
      } else router.replace(jobRoute(id));
    } catch (error) {
      Alert.alert(
        id ? 'Saved, but trial did not start' : 'Could not save automation',
        error instanceof Error ? error.message : String(error)
      );
    }
  };
  const designer = value?.workflow === 'ui-designer';
  return (
    <Page title={jobId ? 'Edit automation' : 'Create automation'}>
      {!value ? (
        <>
          <Copy title>{jobId ? 'Loading your automation…' : 'What should Lucid prepare?'}</Copy>
          {!jobId &&
            AUTOMATION_TEMPLATES.map((template) => (
              <Panel key={template.id}>
                <Copy title>{template.name}</Copy>
                <Copy muted>{template.description}</Copy>
                <Action
                  label={
                    template.id === 'custom'
                      ? 'Describe an idea'
                      : `Use ${template.name.toLowerCase()}`
                  }
                  secondary
                  onPress={() =>
                    setValue(
                      startingInput(
                        template.id,
                        config?.codeProvider ?? 'codex',
                        config?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
                      )
                    )
                  }
                />
              </Panel>
            ))}
        </>
      ) : reviewing ? (
        <>
          <Panel>
            <Copy title>{value.name}</Copy>
            <Copy>{value.brief}</Copy>
            <Copy muted>Runs on {state.snapshot?.computerName ?? 'your paired computer'}</Copy>
            <Copy muted>{scheduleLabel(value.schedule)}</Copy>
            {value.workflow === 'agent' ? (
              <>
                <Copy muted>
                  Sources ·{' '}
                  {value.sources.map((source) => AUTOMATION_SOURCE_LABELS[source]).join(', ') ||
                    'Your instructions'}
                </Copy>
                <Copy muted>
                  Output · A report saved in Automations
                  {value.reviewRequired ? ', waiting for your review' : ''}.
                </Copy>
              </>
            ) : (
              <>
                <Copy muted>
                  References · {value.pinterestUrl ?? 'Your brief and saved guidance'}
                </Copy>
                <Copy muted>Designs · {value.figmaUrl}</Copy>
                <Copy muted>
                  The trial studies your taste and proposes guidance. After reviewing it, use Run
                  now to create Figma directions.
                </Copy>
              </>
            )}
            <Copy muted>
              {value.catchUp === 'once'
                ? 'Catch up once when the computer returns.'
                : 'Skip runs missed while the computer is unavailable.'}
            </Copy>
            <Copy muted>
              {value.provider === 'codex' ? 'Codex' : 'Claude'} · {value.model} · up to{' '}
              {value.timeoutMinutes} minutes and {value.maxToolCalls} tool calls per run.
            </Copy>
            <Copy muted>
              {jobId
                ? 'Saving keeps the schedule’s current on/off setting.'
                : 'Saved paused. Try it, review the result, then enable the schedule from its page.'}
            </Copy>
            <Action
              label={savedId ? 'Try now' : 'Save & try once'}
              disabled={disabled}
              onPress={() => void save(true)}
            />
            <Action
              label={savedId ? 'Open saved automation' : jobId ? 'Save changes' : 'Save paused'}
              secondary
              disabled={disabled}
              onPress={() => void save(false)}
            />
            {!savedId && (
              <Action label="Back to settings" secondary onPress={() => setReviewing(false)} />
            )}
          </Panel>
        </>
      ) : (
        <>
          <Panel>
            <Field
              label="Name"
              placeholder="My morning briefing"
              value={value.name}
              onChangeText={(name) => patch({ name })}
            />
            <Field
              label="What should Lucid do?"
              placeholder={
                designer
                  ? 'Describe the product, the screen or cards, and the directions you want to explore…'
                  : 'Describe the goal, what to look at, and what a useful result should contain…'
              }
              multiline
              value={value.brief}
              onChangeText={(brief) => patch({ brief })}
            />
            <Copy muted>
              {designer
                ? 'Your brief and saved guidance define the product’s design rules.'
                : 'Lucid can research your selected sources and prepare a report. Changes to tasks, notes or external services are proposed for you to review.'}
            </Copy>
          </Panel>
          <Panel>
            <Copy title>Sources and output</Copy>
            {value.workflow === 'agent' ? (
              <>
                <View style={row}>
                  {(Object.keys(AUTOMATION_SOURCE_LABELS) as AutomationSource[]).map((source) => {
                    const supported = state.snapshot?.supportedSources?.includes(source) ?? true;
                    return (
                      <Action
                        key={source}
                        label={`${AUTOMATION_SOURCE_LABELS[source]}${supported ? '' : ' · Connect first'}`}
                        secondary
                        selected={value.sources.includes(source)}
                        disabled={!supported && !value.sources.includes(source)}
                        onPress={() =>
                          patch({
                            sources: value.sources.includes(source)
                              ? value.sources.filter((entry) => entry !== source)
                              : [...value.sources, source],
                          })
                        }
                      />
                    );
                  })}
                </View>
                {state.snapshot?.supportedSources &&
                  !state.snapshot.supportedSources.includes('notes') && (
                    <Copy muted>
                      Connect a Notes folder on your computer to use notes as a source.
                    </Copy>
                  )}
                <View style={{ ...row, alignItems: 'center' }}>
                  <Switch
                    accessibilityLabel="Ask me to review each result"
                    value={value.reviewRequired}
                    onValueChange={(reviewRequired) => patch({ reviewRequired })}
                  />
                  <Copy>Ask me to review each result</Copy>
                </View>
                <Copy muted>Results are saved here in Automations.</Copy>
              </>
            ) : (
              <>
                <Field
                  label="Pinterest board · optional"
                  placeholder="https://www.pinterest.com/you/board/"
                  value={value.pinterestUrl ?? ''}
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={(text) => patch({ pinterestUrl: text.trim() || undefined })}
                />
                <Field
                  label="Figma file"
                  placeholder="https://www.figma.com/design/…"
                  value={value.figmaUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={(figmaUrl) => patch({ figmaUrl })}
                />
                <Copy muted>
                  {state.snapshot?.connections.figma
                    ? 'Figma is configured on your computer. A design run checks file access.'
                    : 'Connect Figma on your computer before generating designs. In its terminal, run lucidity setup-design figma.'}
                </Copy>
                <Copy muted>
                  Designs appear in this Figma file and wait here for your review. Guidance is saved
                  with the automation unless you choose a project.
                </Copy>
              </>
            )}
            {(designer || (value.workflow === 'agent' && value.sources.includes('repository'))) && (
              <>
                <Copy>Project {designer ? '· optional' : ''}</Copy>
                <View style={row}>
                  {designer && (
                    <Action
                      label="No project"
                      secondary
                      selected={!value.repoId}
                      onPress={() => patch({ repoId: undefined })}
                    />
                  )}
                  {repos.map((repo) => (
                    <Action
                      key={repo.id}
                      label={repo.id}
                      secondary
                      selected={value.repoId === repo.id}
                      onPress={() => patch({ repoId: repo.id })}
                    />
                  ))}
                </View>
                {value.repoId && !repos.some((repo) => repo.id === value.repoId) && (
                  <Copy muted>
                    Selected project · {value.repoId}. Reconnect its computer to check availability.
                  </Copy>
                )}
                {!repos.length && (
                  <Copy muted>
                    No projects loaded. Add a project on your computer to use its files.
                  </Copy>
                )}
                {designer && (
                  <Copy muted>
                    A project lets Lucid read docs/taste.md and docs/design.md, and later implement
                    an approved direction on a branch.
                  </Copy>
                )}
              </>
            )}
          </Panel>
          <Panel>
            <Copy title>When should it run?</Copy>
            <ScheduleFields value={value.schedule} onChange={(schedule) => patch({ schedule })} />
            <View style={{ ...row, alignItems: 'center' }}>
              <Switch
                accessibilityLabel="Catch up once after a missed run"
                value={value.catchUp === 'once'}
                onValueChange={(enabled) => patch({ catchUp: enabled ? 'once' : 'skip' })}
              />
              <Copy>Catch up once after a missed run</Copy>
            </View>
            <Copy muted>
              Runs on {state.snapshot?.computerName ?? 'your paired computer'}, which needs to be
              awake and connected.
            </Copy>
          </Panel>
          <Action
            label={advanced ? 'Hide advanced settings' : 'Model and run limits'}
            secondary
            onPress={() => setAdvanced(!advanced)}
          />
          {advanced && (
            <Panel>
              <View style={row}>
                {(['codex', 'claude'] as const).map((provider) => (
                  <Action
                    key={provider}
                    label={provider === 'codex' ? 'Codex' : 'Claude'}
                    secondary
                    selected={value.provider === provider}
                    onPress={() => patch({ provider, model: 'default' })}
                  />
                ))}
              </View>
              <Field
                label="Model"
                value={value.model}
                autoCapitalize="none"
                onChangeText={(model) => patch({ model })}
              />
              <Field
                label="Time limit · minutes"
                value={String(value.timeoutMinutes)}
                keyboardType="number-pad"
                onChangeText={(text) => patch({ timeoutMinutes: Number(text) })}
              />
              <Field
                label="Tool-call limit"
                value={String(value.maxToolCalls)}
                keyboardType="number-pad"
                onChangeText={(text) => patch({ maxToolCalls: Number(text) })}
              />
              {value.workflow === 'ui-designer' && (
                <Field
                  label="Maximum design directions · 1–3"
                  value={String(value.maxDirections)}
                  keyboardType="number-pad"
                  onChangeText={(text) => patch({ maxDirections: Number(text) })}
                />
              )}
            </Panel>
          )}
          <Action
            label="Review setup"
            disabled={disabled}
            onPress={() => {
              if (validate()) setReviewing(true);
            }}
          />
          {!jobId && (
            <Action label="Choose another template" secondary onPress={() => setValue(null)} />
          )}
        </>
      )}
    </Page>
  );
}
