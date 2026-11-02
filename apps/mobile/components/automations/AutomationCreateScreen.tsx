import * as React from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  DisclosureGroup,
  Host,
  List,
  Picker,
  Section,
  Stepper,
  Text,
  Toggle,
} from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled,
  disabled as disabledModifier,
  keyboardType,
  listStyle,
  padding,
  pickerStyle,
  scrollDismissesKeyboard,
  tag,
  textInputAutocapitalization,
} from '@/lib/ui/modifiers';
import {
  AutomationInputSchema,
  AUTOMATION_TEMPLATES,
  AUTOMATION_SOURCE_LABELS,
  type AutomationInput,
  type AutomationSource,
  type AutomationTemplateId,
  usesRepository,
} from '@lucidity/shared';
import { getSharedRoomClient, type RepoRow } from '@/lib/roomClient';
import { useAutomationStore } from '@/stores/automationStore';
import { useComputerAvailability } from '@/stores/computerStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { jobRoute, runRoute, startingInput } from './automationShared';
import { ActionRow, FormField, ListRow, ScheduleRows, useNativePalette } from './nativeRows';

const TEMPLATE_SYMBOLS: Record<string, string> = {
  custom: 'sparkles',
  'daily-briefing': 'sun.max',
  'weekly-plan': 'calendar',
  'notes-review': 'note.text',
  'ui-designer': 'paintpalette',
};
const NO_PROJECT = '__none__';

export default function AutomationCreateScreen() {
  const { jobId, template } = useLocalSearchParams<{ jobId?: string; template?: string }>();
  const router = useRouter();
  const state = useAutomationStore();
  const available = useComputerAvailability('automation');
  const config = useDaemonConfigStore((store) => store.config);
  const palette = useNativePalette();
  const job = state.snapshot?.jobs.find((entry) => entry.id === jobId);

  const start = (id: AutomationTemplateId) =>
    startingInput(
      id,
      config?.codeProvider ?? 'codex',
      config?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    );
  const fromLink = AUTOMATION_TEMPLATES.find((entry) => entry.id === template)?.id;
  const [draft, setDraft] = React.useState<AutomationInput | null>(() =>
    !jobId && fromLink ? start(fromLink) : null
  );
  const value = draft ?? job?.input ?? null;
  const patch = (change: Partial<AutomationInput>) =>
    setDraft((current) => {
      const base = current ?? value;
      return base ? ({ ...base, ...change } as AutomationInput) : base;
    });

  const [advanced, setAdvanced] = React.useState(false);
  const [repos, setRepos] = React.useState<RepoRow[]>([]);
  const [savedId, setSavedId] = React.useState<string>();
  const disabled = !available.canSend || state.saving;
  React.useEffect(() => {
    if (!available.canSend) return;
    let active = true;
    getSharedRoomClient()?.listRepos((reply) => {
      if (active) setRepos(reply);
    });
    return () => {
      active = false;
    };
  }, [available.canSend]);

  const validate = () => {
    const parsed = AutomationInputSchema.safeParse(value);
    if (!parsed.success) {
      Alert.alert(
        'Check the automation',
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
        id ? 'Saved, but the run didn’t start' : 'Couldn’t save the automation',
        error instanceof Error ? error.message : String(error)
      );
    }
  };

  const title = jobId ? 'Edit automation' : 'New automation';
  const computer = state.snapshot?.computerName ?? 'your computer';

  if (!value) {
    return (
      <>
        <Stack.Screen options={{ title }} />
        <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
          <List modifiers={[listStyle('insetGrouped'), padding({ horizontal: palette.gutter })]}>
            {jobId ? (
              <Section>
                <Text>Loading your automation…</Text>
              </Section>
            ) : (
              <Section
                title="Start from"
                footer={<Text>You can change everything on the next screen.</Text>}>
                {AUTOMATION_TEMPLATES.map((entry) => (
                  <ListRow
                    key={entry.id}
                    symbol={TEMPLATE_SYMBOLS[entry.id]}
                    title={entry.name}
                    subtitle={entry.description}
                    onPress={() => setDraft(start(entry.id))}
                  />
                ))}
              </Section>
            )}
          </List>
        </Host>
      </>
    );
  }

  const designer = value.workflow === 'ui-designer';
  const needsProject =
    designer || (value.workflow === 'agent' && usesRepository(value.sources));
  const notesMissing =
    value.workflow === 'agent' &&
    !!state.snapshot?.supportedSources &&
    !state.snapshot.supportedSources.includes('notes');
  const url = [
    textInputAutocapitalization('never'),
    autocorrectionDisabled(true),
    keyboardType('url'),
  ];

  return (
    <>
      <Stack.Screen options={{ title }} />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            scrollDismissesKeyboard('interactively'),
            padding({ horizontal: palette.gutter }),
          ]}>
          <Section
            footer={
              <Text>
                {designer
                  ? 'Your brief and saved guidance set the design rules.'
                  : 'Lucid prepares a result for you to read. It suggests changes to tasks and notes instead of making them.'}
              </Text>
            }>
            <FormField
              initial={value.name}
              placeholder="Name"
              onChangeText={(name) => patch({ name })}
            />
            <FormField
              initial={value.brief}
              multiline
              placeholder={designer ? 'What should it design?' : 'What should Lucid do?'}
              onChangeText={(brief) => patch({ brief })}
            />
          </Section>

          {value.workflow === 'agent' ? (
            <Section
              title="Uses"
              footer={
                notesMissing ? (
                  <Text>Connect a Notes folder on your computer to use Notes.</Text>
                ) : undefined
              }>
              {(Object.keys(AUTOMATION_SOURCE_LABELS) as AutomationSource[]).map((source) => {
                const on = value.sources.includes(source);
                const supported = state.snapshot?.supportedSources?.includes(source) ?? true;
                return (
                  <Toggle
                    key={source}
                    label={AUTOMATION_SOURCE_LABELS[source]}
                    isOn={on}
                    onIsOnChange={(next) =>
                      patch({
                        sources: next
                          ? [...value.sources, source]
                          : value.sources.filter((entry) => entry !== source),
                      })
                    }
                    modifiers={[disabledModifier(!supported && !on)]}
                  />
                );
              })}
            </Section>
          ) : (
            <Section
              title="Design files"
              footer={
                <Text>
                  {state.snapshot?.connections.figma
                    ? 'Figma is connected on your computer.'
                    : 'Connect Figma on your computer first by running lucidity setup-design figma.'}
                </Text>
              }>
              <FormField
                initial={value.figmaUrl}
                placeholder="Figma file link"
                onChangeText={(figmaUrl) => patch({ figmaUrl: figmaUrl.trim() })}
                modifiers={url}
              />
              <FormField
                initial={value.pinterestUrl ?? ''}
                placeholder="Pinterest board (optional)"
                onChangeText={(text) => patch({ pinterestUrl: text.trim() || undefined })}
                modifiers={url}
              />
            </Section>
          )}

          {value.workflow === 'agent' ? (
            <Section>
              <Toggle
                label="Ask me to review each result"
                isOn={value.reviewRequired}
                onIsOnChange={(reviewRequired) => patch({ reviewRequired })}
              />
            </Section>
          ) : null}

          {needsProject ? (
            <Section
              footer={
                !repos.length ? (
                  <Text>Add a project on your computer to use its files.</Text>
                ) : designer ? (
                  <Text>
                    With a project, Lucid reads its design docs and can build a chosen direction on
                    a branch.
                  </Text>
                ) : undefined
              }>
              <Picker
                label="Project"
                selection={value.repoId ?? NO_PROJECT}
                onSelectionChange={(repoId: string) =>
                  patch({ repoId: repoId === NO_PROJECT ? undefined : repoId })
                }
                modifiers={[pickerStyle('menu')]}>
                {designer || !value.repoId ? (
                  <Text modifiers={[tag(NO_PROJECT)]}>{designer ? 'None' : 'Choose'}</Text>
                ) : null}
                {repos.map((repo) => (
                  <Text key={repo.id} modifiers={[tag(repo.id)]}>
                    {repo.id}
                  </Text>
                ))}
                {value.repoId && !repos.some((repo) => repo.id === value.repoId) ? (
                  <Text modifiers={[tag(value.repoId)]}>{value.repoId}</Text>
                ) : null}
              </Picker>
            </Section>
          ) : null}

          <Section
            title="Schedule"
            footer={
              <Text>
                {`Runs on ${computer} while it’s awake.`}
                {jobId || value.schedule.frequency === 'manual'
                  ? ''
                  : ' New automations start paused until you turn the schedule on.'}
              </Text>
            }>
            <ScheduleRows value={value.schedule} onChange={(schedule) => patch({ schedule })} />
            {value.schedule.frequency !== 'manual' ? (
              <Toggle
                label="Catch up missed runs"
                isOn={value.catchUp === 'once'}
                onIsOnChange={(on) => patch({ catchUp: on ? 'once' : 'skip' })}
              />
            ) : null}
          </Section>

          <Section>
            <DisclosureGroup
              label="Model and limits"
              isExpanded={advanced}
              onIsExpandedChange={setAdvanced}>
              <Picker
                label="Provider"
                selection={value.provider}
                onSelectionChange={(provider: 'codex' | 'claude') =>
                  patch({ provider, model: 'default' })
                }
                modifiers={[pickerStyle('menu')]}>
                <Text modifiers={[tag('codex')]}>Codex</Text>
                <Text modifiers={[tag('claude')]}>Claude</Text>
              </Picker>
              <FormField
                key={value.provider}
                initial={value.model}
                placeholder="Model (default)"
                onChangeText={(model) => patch({ model: model.trim() || 'default' })}
                modifiers={[textInputAutocapitalization('never'), autocorrectionDisabled(true)]}
              />
              <Stepper
                label={`Time limit: ${value.timeoutMinutes} min`}
                value={value.timeoutMinutes}
                min={1}
                max={60}
                step={5}
                onValueChange={(timeoutMinutes) => patch({ timeoutMinutes })}
              />
              <Stepper
                label={`Tool calls: ${value.maxToolCalls}`}
                value={value.maxToolCalls}
                min={5}
                max={200}
                step={5}
                onValueChange={(maxToolCalls) => patch({ maxToolCalls })}
              />
              {value.workflow === 'ui-designer' ? (
                <Stepper
                  label={`Directions: ${value.maxDirections}`}
                  value={value.maxDirections}
                  min={1}
                  max={3}
                  onValueChange={(maxDirections) => patch({ maxDirections })}
                />
              ) : null}
            </DisclosureGroup>
          </Section>

          <Section>
            <ActionRow
              symbol="play.fill"
              label={savedId ? 'Try it now' : jobId ? 'Save and run now' : 'Save and try it now'}
              disabled={disabled}
              onPress={() => void save(true)}
            />
            <ActionRow
              symbol="checkmark"
              label={savedId ? 'Open automation' : jobId ? 'Save changes' : 'Save for later'}
              disabled={disabled}
              onPress={() => void save(false)}
            />
            {!jobId && !savedId ? (
              <ListRow
                title="Start from a different template"
                chevron={false}
                onPress={() => setDraft(null)}
              />
            ) : null}
          </Section>
        </List>
      </Host>
    </>
  );
}
