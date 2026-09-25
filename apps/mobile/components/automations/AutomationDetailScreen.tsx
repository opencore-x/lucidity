import * as React from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { HStack, Host, List, Section, Spacer, Text, Toggle } from '@expo/ui/swift-ui';
import {
  disabled as disabledModifier,
  foregroundStyle,
  lineLimit,
  listStyle,
  padding,
  refreshable,
} from '@/lib/ui/modifiers';
import {
  AUTOMATION_SOURCE_LABELS,
  type AutomationCommand,
  type AutomationSchedule,
} from '@lucidity/shared';
import { useAutomationStore } from '@/stores/automationStore';
import { useComputerAvailability } from '@/stores/computerStore';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import {
  RUN_STATUS,
  editRoute,
  inSentence,
  isPaused,
  runRoute,
  useAutomationRefresh,
  whenNext,
  whenPast,
} from './automationShared';
import { ActionRow, ListRow, MUTED, ScheduleRows, useNativePalette } from './nativeRows';

const RECENT = 5;

export default function AutomationDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const state = useAutomationStore();
  useAutomationRefresh();
  const available = useComputerAvailability('automation');
  const palette = useNativePalette();
  // Remounts the schedule toggle when a change is refused, so it shows the real state again.
  const [toggleKey, setToggleKey] = React.useState(0);

  const job = state.snapshot?.jobs.find((entry) => entry.id === id);
  const disabled = state.saving || !available.canSend;
  const act = async (command: AutomationCommand) => {
    try {
      const result = await state.command(command);
      if (result.runId) router.push(runRoute(result.runId));
      return true;
    } catch (error) {
      Alert.alert(
        'Could not change automation',
        error instanceof Error ? error.message : String(error)
      );
      return false;
    }
  };

  const runs = state.snapshot?.runs.filter((run) => run.jobId === id) ?? [];
  const running = state.snapshot?.pendingRuns.find(
    (run) => run.jobId === id && run.status === 'running'
  );
  const computer = state.snapshot?.computerName ?? 'your computer';

  if (!job) {
    return (
      <>
        <Stack.Screen options={{ title: 'Automation' }} />
        <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
          <List modifiers={[listStyle('insetGrouped')]}>
            <Section>
              <Text modifiers={[foregroundStyle(MUTED)]}>
                {state.loading ? 'Loading…' : 'Connect your computer to load this automation.'}
              </Text>
            </Section>
          </List>
        </Host>
      </>
    );
  }

  const manual = job.schedule.frequency === 'manual';
  const paused = isPaused(job, state.updatedAt);
  const scheduleNote = manual
    ? 'Runs only when you start it.'
    : job.pausedUntil && paused
      ? `Paused until ${inSentence(whenNext(job.pausedUntil))}.`
      : paused
        ? 'Paused. Turn it on to run on this schedule.'
        : job.nextRunAt
          ? `Next run ${inSentence(whenNext(job.nextRunAt))} on ${computer}.`
          : `Runs on ${computer}.`;
  const workOff =
    !manual && !paused && state.snapshot?.scheduledWork === false
      ? ' Scheduled runs are turned off on this computer.'
      : '';
  const sources =
    job.input?.workflow === 'agent'
      ? job.input.sources.map((source) => AUTOMATION_SOURCE_LABELS[source]).join(', ') ||
        'Your instructions only'
      : null;
  const changeSchedule = (schedule: AutomationSchedule) =>
    void act({ action: 'schedule', jobId: id, schedule });

  return (
    <>
      <Stack.Screen
        options={{
          title: job.name,
          headerRight: job.input
            ? () => (
                <HeaderGlassButton
                  systemImage="pencil"
                  onPress={() => router.push(editRoute(id))}
                  accessibilityLabel="Edit automation"
                />
              )
            : undefined,
        }}
      />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            padding({ horizontal: palette.gutter }),
            refreshable(() => state.refresh()),
          ]}>
          <Section>
            {running ? (
              <ListRow
                busy
                title="Running now"
                subtitle={`Started ${inSentence(whenPast(running.startedAt))}`}
                onPress={() => router.push(runRoute(running.id))}
              />
            ) : (
              <ActionRow
                symbol="play.fill"
                label="Run now"
                disabled={disabled}
                onPress={() =>
                  void act({
                    action: 'run',
                    jobId: id,
                    stage: job.kind === 'agent' ? 'agent' : 'design',
                  })
                }
              />
            )}
            {job.input?.workflow === 'ui-designer' ? (
              <ActionRow
                symbol="eye"
                label="Study my taste"
                disabled={disabled || !!running}
                onPress={() => void act({ action: 'run', jobId: id, stage: 'taste' })}
              />
            ) : null}
          </Section>

          {job.input ? (
            <Section title="Instructions">
              <Text modifiers={[lineLimit(6)]}>{job.input.brief}</Text>
              {sources ? (
                <HStack>
                  <Text>Uses</Text>
                  <Spacer />
                  <Text modifiers={[foregroundStyle(MUTED), lineLimit(1)]}>{sources}</Text>
                </HStack>
              ) : null}
            </Section>
          ) : null}

          <Section title="Schedule" footer={<Text>{scheduleNote + workOff}</Text>}>
            {!manual ? (
              <Toggle
                key={`${toggleKey}-${paused}`}
                label="On"
                isOn={!paused}
                onIsOnChange={(enabled) =>
                  void act({ action: 'enable', jobId: id, enabled }).then((saved) => {
                    if (!saved) setToggleKey((key) => key + 1);
                  })
                }
                modifiers={[disabledModifier(disabled)]}
              />
            ) : null}
            <ScheduleRows value={job.schedule} onChange={changeSchedule} disabled={disabled} />
          </Section>

          <Section
            title="Recent runs"
            footer={
              runs.length ? undefined : (
                <Text>Try a run and check the result before you rely on the schedule.</Text>
              )
            }>
            {runs.slice(0, RECENT).map((run) => {
              const look = RUN_STATUS[run.status];
              return (
                <ListRow
                  key={run.id}
                  symbol={look.symbol}
                  symbolColor={palette.tone(look.tone)}
                  title={look.label}
                  subtitle={whenPast(run.startedAt)}
                  onPress={() => router.push(runRoute(run.id))}
                />
              );
            })}
            {runs.length ? (
              <ListRow
                title="All runs"
                onPress={() => router.push('/automations?view=history' as Href)}
              />
            ) : null}
          </Section>
        </List>
      </Host>
    </>
  );
}
