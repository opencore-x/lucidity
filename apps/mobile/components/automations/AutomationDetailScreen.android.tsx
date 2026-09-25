import * as React from 'react';
import { Alert, Switch, View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import {
  AUTOMATION_SOURCE_LABELS,
  type AutomationCommand,
  type AutomationSchedule,
} from '@lucidity/shared';
import { useAutomationStore } from '@/stores/automationStore';
import { useComputerAvailability } from '@/stores/computerStore';
import {
  Action,
  Copy,
  Page,
  Panel,
  row,
  scheduleLabel,
  ScheduleFields,
  runRoute,
  editRoute,
} from './controls';

export default function AutomationDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const state = useAutomationStore();
  const available = useComputerAvailability('automation');
  const job = state.snapshot?.jobs.find((job) => job.id === id);
  const [schedule, setSchedule] = React.useState<AutomationSchedule | null>(null);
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
  const paused = !job?.enabled || (!!job.pausedUntil && Date.parse(job.pausedUntil) > Date.parse(state.updatedAt ?? job.updatedAt));
  return (
    <Page title={job?.name ?? 'Automation'}>
      {!job ? (
        <Copy>
          {state.loading ? 'Loading automation…' : 'Connect your computer to load this automation.'}
        </Copy>
      ) : (
        <>
          <Panel>
            <Copy title>{job.name}</Copy>
            {job.input && <Copy>{job.input.brief}</Copy>}
            {job.input?.workflow === 'agent' && (
              <Copy muted>
                Sources ·{' '}
                {job.input.sources.map((source) => AUTOMATION_SOURCE_LABELS[source]).join(', ') ||
                  'Your instructions'}
              </Copy>
            )}
            <Copy muted>Runs on {state.snapshot?.computerName ?? 'your paired computer'}</Copy>
            <Copy muted>{scheduleLabel(job.schedule)}</Copy>
            <View style={{ ...row, alignItems: 'center' }}>
              <Switch
                accessibilityLabel={`Enable schedule for ${job.name}`}
                value={!paused}
                disabled={disabled || job.schedule.frequency === 'manual'}
                onValueChange={(enabled) => void act({ action: 'enable', jobId: id, enabled })}
              />
              <Copy>
                {job.schedule.frequency === 'manual'
                  ? 'Manual runs only'
                  : job.pausedUntil && paused
                    ? `Paused until ${new Date(job.pausedUntil).toLocaleString()}`
                    : paused
                      ? 'Schedule paused'
                      : 'Schedule on'}
              </Copy>
            </View>
            {!paused && job.nextRunAt && (
              <Copy muted>Next · {new Date(job.nextRunAt).toLocaleString()}</Copy>
            )}
            {job.enabled && state.snapshot?.scheduledWork === false && (
              <Copy muted>Scheduled AI work is off on this computer.</Copy>
            )}
            <Copy muted>
              {job.catchUp === 'once'
                ? 'If a run is missed, run once when the computer is available again.'
                : 'Missed runs are skipped. The next scheduled run proceeds normally.'}
            </Copy>
            <View style={row}>
              {running ? (
                <Action label="View progress" onPress={() => router.push(runRoute(running.id))} />
              ) : (
                <Action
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
              {job.input && (
                <Action
                  label="Edit"
                  secondary
                  disabled={disabled}
                  onPress={() => router.push(editRoute(id))}
                />
              )}
              <Action
                label="Change schedule"
                secondary
                disabled={disabled}
                onPress={() => setSchedule(job.schedule)}
              />
            </View>
            {job.input?.workflow === 'ui-designer' && (
              <Action
                label="Study taste"
                secondary
                disabled={disabled || !!running}
                onPress={() => void act({ action: 'run', jobId: id, stage: 'taste' })}
              />
            )}
          </Panel>
          {schedule && (
            <Panel>
              <Copy title>Schedule</Copy>
              <ScheduleFields value={schedule} onChange={setSchedule} />
              <Copy muted>
                Changing the schedule keeps its current on/off setting. Manual turns it off.
              </Copy>
              <View style={row}>
                <Action
                  label="Save schedule"
                  disabled={disabled}
                  onPress={() =>
                    void act({ action: 'schedule', jobId: id, schedule }).then((saved) => {
                      if (saved) setSchedule(null);
                    })
                  }
                />
                <Action label="Cancel" secondary onPress={() => setSchedule(null)} />
              </View>
            </Panel>
          )}
          <Copy title>Recent runs</Copy>
          {!runs.length && (
            <Copy muted>Try a run and review its result here before enabling a schedule.</Copy>
          )}
          {runs.map((run) => (
            <Panel key={run.id}>
              <Copy muted>
                {new Date(run.startedAt).toLocaleString()} · {run.status.replaceAll('_', ' ')}
              </Copy>
              <Copy>{(run.error ?? run.summary).slice(0, 240)}</Copy>
              <Action label="Open result" secondary onPress={() => router.push(runRoute(run.id))} />
            </Panel>
          ))}
          <Action
            label="All run history"
            secondary
            onPress={() => router.push('/automations?view=history' as Href)}
          />
        </>
      )}
    </Page>
  );
}
