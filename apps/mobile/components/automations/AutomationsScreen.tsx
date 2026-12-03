import * as React from 'react';
import { useWebhookAutomations, webhookStatus } from '@/api/webhookAutomations';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import {
  ContentUnavailableView,
  DisclosureGroup,
  Host,
  List,
  Section,
  Text,
  Toggle,
} from '@expo/ui/swift-ui';
import { disabled, foregroundStyle, listStyle, padding, refreshable } from '@/lib/ui/modifiers';
import { AUTOMATION_TEMPLATES, isSystemAutomation, type AutomationRun } from '@lucidity/shared';
import { useAutomationStore } from '@/stores/automationStore';
import { useComputerAvailability } from '@/stores/computerStore';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { useAutomationChatAccess } from './AutomationChatAccess';
import {
  RUN_STATUS,
  attentionByJob,
  inSentence,
  isPaused,
  jobRoute,
  jobSymbol,
  runRoute,
  shortSchedule,
  useAutomationRefresh,
  whenPast,
} from './automationShared';
import { ActionRow, ListRow, useNativePalette } from './nativeRows';

const TEMPLATE_SYMBOLS: Record<string, string> = {
  custom: 'sparkles',
  'daily-briefing': 'sun.max',
  'weekly-plan': 'calendar',
  'notes-review': 'note.text',
  'ui-designer': 'paintpalette',
};

function dayHeading(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}

function byDay(runs: AutomationRun[]) {
  const groups: { heading: string; runs: AutomationRun[] }[] = [];
  for (const run of runs) {
    const heading = dayHeading(run.startedAt);
    const last = groups[groups.length - 1];
    if (last?.heading === heading) last.runs.push(run);
    else groups.push({ heading, runs: [run] });
  }
  return groups;
}

export default function AutomationsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ view?: string }>();
  const history = params.view === 'history';
  const webhooks = useWebhookAutomations(!history);
  const state = useAutomationStore();
  const availability = useAutomationRefresh();
  const creating = useComputerAvailability('automation');
  const chat = useAutomationChatAccess();
  const palette = useNativePalette();
  // Remounts the chat toggle when a confirmation is cancelled, so it snaps back.
  const [chatKey, setChatKey] = React.useState(0);
  const [systemOpen, setSystemOpen] = React.useState(false);

  const snapshot = state.snapshot;
  const attention = attentionByJob(snapshot?.pendingRuns ?? []);
  const running = snapshot?.pendingRuns.filter((run) => run.status === 'running') ?? [];
  const jobs = snapshot?.jobs.filter((job) => !isSystemAutomation(job.id)) ?? [];
  const system = snapshot?.jobs.filter((job) => isSystemAutomation(job.id)) ?? [];
  const computer = snapshot?.computerName ?? 'your computer';

  const create = (template?: string) => {
    if (!creating.canSend) {
      Alert.alert(creating.title, creating.detail);
      return;
    }
    router.push(
      (template ? `/automation-create?template=${template}` : '/automation-create') as Href
    );
  };
  const changeChatAccess = () =>
    Alert.alert(
      chat.enabled ? 'Turn off chat access?' : 'Let Lucid chat manage automations?',
      'Lucid restarts on your computer to apply this.',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => setChatKey((key) => key + 1) },
        { text: 'Restart Lucid', onPress: chat.toggle },
      ],
      { onDismiss: () => setChatKey((key) => key + 1) }
    );

  const status = (
    <>
      {!availability.canSend ? (
        <Section
          footer={
            <Text>
              {availability.detail}
              {state.updatedAt
                ? ` Showing what was saved ${inSentence(whenPast(state.updatedAt))}.`
                : ''}
            </Text>
          }>
          <ListRow
            symbol="laptopcomputer"
            symbolColor={palette.orange}
            title={availability.title}
          />
        </Section>
      ) : null}
      {state.error ? (
        <Section>
          <Text modifiers={[foregroundStyle(palette.red)]}>{state.error}</Text>
        </Section>
      ) : null}
    </>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: history ? 'Run history' : 'Automations',
          headerRight: history
            ? undefined
            : () => (
                <HeaderGlassButton
                  systemImage="plus"
                  onPress={() => create()}
                  accessibilityLabel="New automation"
                />
              ),
        }}
      />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            padding({ horizontal: palette.gutter }),
            refreshable(async () => { await Promise.allSettled([state.refresh(), ...(history ? [] : [webhooks.refetch()])]); }),
          ]}>
          {status}
          {history ? (
            <>
              {snapshot && !snapshot.runs.length ? (
                <Section>
                  <ContentUnavailableView
                    title="No runs yet"
                    systemImage="clock"
                    description="Finished, skipped and failed runs show up here."
                  />
                </Section>
              ) : null}
              {byDay(snapshot?.runs ?? []).map((group) => (
                <Section key={group.heading} title={group.heading}>
                  {group.runs.map((run) => {
                    const look = RUN_STATUS[run.status];
                    return (
                      <ListRow
                        key={run.id}
                        symbol={look.symbol}
                        symbolColor={palette.tone(look.tone)}
                        title={run.jobName}
                        subtitle={`${look.label} · ${new Date(run.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
                        onPress={() => router.push(runRoute(run.id))}
                      />
                    );
                  })}
                </Section>
              ))}
              {snapshot?.nextBefore ? (
                <Section>
                  <ActionRow
                    label="Show older runs"
                    busy={state.loading}
                    onPress={() => void state.refresh({ before: snapshot.nextBefore })}
                  />
                </Section>
              ) : null}
            </>
          ) : (
            <>
              {attention.length ? (
                <Section title="Needs attention">
                  {attention.map((group) => {
                    const look = RUN_STATUS[group.status];
                    return (
                      <ListRow
                        key={group.jobId ?? group.jobName}
                        symbol={look.symbol}
                        symbolColor={palette.tone(look.tone)}
                        title={group.jobName}
                        subtitle={group.detail}
                        onPress={() =>
                          router.push(
                            group.runs.length > 1 && group.jobId
                              ? jobRoute(group.jobId)
                              : runRoute(group.latest.id)
                          )
                        }
                      />
                    );
                  })}
                </Section>
              ) : null}

              {running.length ? (
                <Section title="Running">
                  {running.map((run) => (
                    <ListRow
                      key={run.id}
                      busy
                      title={run.jobName}
                      subtitle={`Started ${inSentence(whenPast(run.startedAt))}`}
                      onPress={() => router.push(runRoute(run.id))}
                    />
                  ))}
                </Section>
              ) : null}

              {snapshot && !jobs.length ? (
                <Section
                  title="Get started"
                  footer={
                    <Text>Try a run first. Turn on its schedule once you like the result.</Text>
                  }>
                  {AUTOMATION_TEMPLATES.map((template) => (
                    <ListRow
                      key={template.id}
                      symbol={TEMPLATE_SYMBOLS[template.id]}
                      title={template.name}
                      subtitle={template.description}
                      onPress={() => create(template.id)}
                    />
                  ))}
                </Section>
              ) : null}

              {jobs.length ? (
                <Section
                  title="Your automations"
                  footer={
                    <Text>
                      {`Runs on ${computer} while it’s awake.`}
                      {snapshot?.scheduledWork === false
                        ? ' Scheduled runs are turned off on this computer.'
                        : ''}
                    </Text>
                  }>
                  {jobs.map((job) => {
                    const paused =
                      job.schedule.frequency !== 'manual' && isPaused(job, state.updatedAt);
                    return (
                      <ListRow
                        key={job.id}
                        symbol={jobSymbol(job)}
                        title={job.name}
                        subtitle={shortSchedule(job.schedule)}
                        trailing={paused ? 'Paused' : undefined}
                        onPress={() => router.push(jobRoute(job.id))}
                      />
                    );
                  })}
                </Section>
              ) : null}

              {((webhooks.data?.length ?? 0) > 0 || webhooks.showError) && (
                <Section title="Webhook automations">
                  {webhooks.data?.map(rule => (
                    <ListRow key={rule.id} symbol="bell.badge" title={rule.name} subtitle={webhookStatus(rule)}
                      onPress={() => router.push({ pathname: '/automation-webhook/[id]', params: { id: rule.id } } as Href)} />
                  ))}
                  {webhooks.showError && <ActionRow label="Retry loading webhook automations" onPress={() => void webhooks.refetch()} />}
                </Section>
              )}

              {system.length ? (
                <Section>
                  <DisclosureGroup
                    label="System maintenance"
                    isExpanded={systemOpen}
                    onIsExpandedChange={setSystemOpen}>
                    {system.map((job) => (
                      <ListRow
                        key={job.id}
                        symbol={jobSymbol(job)}
                        title={job.name}
                        subtitle={shortSchedule(job.schedule)}
                        onPress={() => router.push(jobRoute(job.id))}
                      />
                    ))}
                  </DisclosureGroup>
                </Section>
              ) : null}

              <Section>
                <ListRow
                  symbol="clock.arrow.circlepath"
                  title="Run history"
                  onPress={() => router.push('/automations?view=history' as Href)}
                />
              </Section>

              <Section
                footer={
                  <Text>
                    {chat.saving
                      ? 'Restarting Lucid…'
                      : 'Lets Lucid chat create and manage automations when you ask. Changing this restarts Lucid.'}
                  </Text>
                }>
                <Toggle
                  key={chatKey}
                  label="Manage from chat"
                  isOn={chat.enabled}
                  onIsOnChange={changeChatAccess}
                  modifiers={[disabled(!chat.canChange)]}
                />
              </Section>
            </>
          )}
        </List>
      </Host>
    </>
  );
}
