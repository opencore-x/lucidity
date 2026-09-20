import * as React from 'react';
import { Alert, View, Switch } from 'react-native';
import { useRouter } from 'expo-router';
import {
  DeckDesignerInputSchema,
  type AutomationJob,
  type DeckDesignerInput,
  type AutomationSchedule,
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
  runRoute,
} from './controls';

export default function AutomationsScreen() {
  const router = useRouter();
  const state = useAutomationStore();
  const availability = useComputerAvailability('automation');
  const [editing, setEditing] = React.useState<AutomationJob | 'new' | null>(null);
  const [scheduleJob, setScheduleJob] = React.useState<AutomationJob | null>(null);
  const [filter, setFilter] = React.useState<'review' | 'all'>('review');
  const disabled = !availability.canSend || state.saving;
  const act = async (command: Parameters<typeof state.command>[0]) => {
    try {
      const result = await state.command(command);
      if (result.runId) router.push(runRoute(result.runId));
    } catch (error) {
      Alert.alert(
        'Could not change automation',
        String(error instanceof Error ? error.message : error)
      );
    }
  };
  const runs =
    filter === 'all'
      ? (state.snapshot?.runs ?? [])
      : (state.snapshot?.pendingRuns.map((pending) => ({
          ...pending,
          summary:
            state.snapshot?.runs.find((run) => run.id === pending.id)?.summary ??
            'Open this run to review its saved output.',
          error: state.snapshot?.runs.find((run) => run.id === pending.id)?.error,
        })) ?? []);
  return (
    <Page title="Automations">
      <Panel>
        <Copy title>Work to come back to</Copy>
        <Copy muted>
          Review designs and scheduled work from your computer. Jobs keep running when you close the
          app.
        </Copy>
        <Action
          label="Set up Deck designer"
          disabled={disabled}
          onPress={() => setEditing('new')}
        />
        {state.snapshot && !state.snapshot.scheduledWork && (
          <Copy muted>
            Scheduled AI work is switched off on this computer. You can still run a job manually.
          </Copy>
        )}
      </Panel>
      {editing && (
        <DesignerForm
          key={editing === 'new' ? 'new' : editing.id}
          job={editing === 'new' ? undefined : editing}
          close={() => setEditing(null)}
        />
      )}
      {scheduleJob && <ScheduleEditor job={scheduleJob} close={() => setScheduleJob(null)} />}
      {state.snapshot?.jobs.map((job) => {
        const paused =
          !job.enabled ||
          (!!job.pausedUntil &&
            Date.parse(job.pausedUntil) > Date.parse(state.updatedAt ?? job.updatedAt));
        const running = state.snapshot?.runs.find(
          (run) => run.jobId === job.id && run.status === 'running'
        );
        return (
          <Panel key={job.id}>
            <View style={{ ...row, alignItems: 'center', justifyContent: 'space-between' }}>
              <Copy title>{job.name}</Copy>
              <Switch
                accessibilityLabel={`Enable ${job.name}`}
                disabled={disabled}
                value={!paused}
                onValueChange={(enabled) => void act({ action: 'enable', jobId: job.id, enabled })}
              />
            </View>
            <Copy muted>{scheduleLabel(job.schedule)}</Copy>
            <Copy muted>
              {job.pausedUntil && paused
                ? `Paused until ${new Date(job.pausedUntil).toLocaleString()}`
                : paused
                  ? 'Paused'
                  : job.nextRunAt
                    ? `Next run · ${new Date(job.nextRunAt).toLocaleString()}`
                    : 'No next run'}
            </Copy>
            <View style={row}>
              {running ? (
                <Action
                  label="View running job"
                  onPress={() => router.push(runRoute(running.id))}
                />
              ) : (
                <Action
                  label="Run now"
                  disabled={disabled}
                  onPress={() => void act({ action: 'run', jobId: job.id, stage: 'design' })}
                />
              )}
              <Action
                label="Schedule"
                secondary
                disabled={disabled}
                onPress={() => setScheduleJob(job)}
              />
              {job.kind === 'deck-designer' && (
                <Action
                  label="Edit designer"
                  secondary
                  disabled={disabled}
                  onPress={() => setEditing(job)}
                />
              )}
              {job.kind === 'deck-designer' && (
                <Action
                  label="Study my taste"
                  secondary
                  disabled={disabled || !!running}
                  onPress={() => void act({ action: 'run', jobId: job.id, stage: 'taste' })}
                />
              )}
            </View>
          </Panel>
        );
      })}
      <View style={row}>
        <Action
          label="Needs review"
          secondary
          selected={filter === 'review'}
          onPress={() => setFilter('review')}
        />
        <Action
          label="All runs"
          secondary
          selected={filter === 'all'}
          onPress={() => setFilter('all')}
        />
      </View>
      {!runs.length && (
        <Panel>
          <Copy muted>
            {state.loading
              ? 'Loading runs…'
              : filter === 'review'
                ? 'Nothing waiting for review. Finished designs will appear here.'
                : 'No runs saved yet.'}
          </Copy>
        </Panel>
      )}
      {runs.map((run) => (
        <Panel key={run.id}>
          <Copy title>{run.jobName}</Copy>
          <Copy muted>
            {run.status.replaceAll('_', ' ')} · {new Date(run.startedAt).toLocaleString()}
          </Copy>
          <Copy>{run.error ?? run.summary.slice(0, 400)}</Copy>
          <Action label="Open run" secondary onPress={() => router.push(runRoute(run.id))} />
        </Panel>
      ))}
      {filter === 'all' && state.snapshot?.nextBefore && (
        <Action
          label="Load earlier runs"
          secondary
          disabled={state.loading || !availability.canSend}
          onPress={() => void state.refresh({ before: state.snapshot?.nextBefore })}
        />
      )}
    </Page>
  );
}

function ScheduleEditor({ job, close }: { job: AutomationJob; close: () => void }) {
  const state = useAutomationStore();
  const [schedule, setSchedule] = React.useState<AutomationSchedule>(job.schedule);
  return (
    <Panel>
      <Copy title>{job.name} schedule</Copy>
      <ScheduleFields value={schedule} onChange={setSchedule} />
      <View style={row}>
        <Action
          label="Save schedule"
          disabled={state.saving}
          onPress={() => {
            void state
              .command({ action: 'schedule', jobId: job.id, schedule })
              .then(close)
              .catch((error) => Alert.alert('Could not save schedule', error.message));
          }}
        />
        <Action
          label="Pause for two weeks"
          secondary
          disabled={state.saving}
          onPress={() => {
            void state
              .command({
                action: 'enable',
                jobId: job.id,
                enabled: true,
                pausedUntil: new Date(Date.now() + 14 * 86400_000).toISOString(),
              })
              .then(close)
              .catch((error) => Alert.alert('Could not pause', error.message));
          }}
        />
        <Action label="Close" secondary onPress={close} />
      </View>
    </Panel>
  );
}

function DesignerForm({ job, close }: { job?: AutomationJob; close: () => void }) {
  const state = useAutomationStore();
  const config = useDaemonConfigStore((state) => state.config);
  const [repos, setRepos] = React.useState<RepoRow[]>([]);
  const [value, setValue] = React.useState<DeckDesignerInput>(
    () =>
      job?.input ?? {
        name: 'Deck designer',
        repoId: '',
        pinterestUrl: '',
        figmaUrl: '',
        brief:
          'Explore Today, Focus and GitHub cards for Lucidity’s 4:3 Dashboard Deck. Preserve existing interactions and show light and dark designs.',
        provider: config?.codeProvider ?? 'codex',
        model: config?.codeModel ?? 'default',
        maxDirections: 3,
        timeoutMinutes: 15,
        maxToolCalls: 60,
        enabled: false,
        catchUp: 'skip',
        schedule: {
          frequency: 'weekly',
          time: '10:00',
          dayOfWeek: 0,
          everyHours: 4,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      }
  );
  React.useEffect(() => {
    getSharedRoomClient()?.listRepos(setRepos);
  }, []);
  const patch = (changes: Partial<DeckDesignerInput>) =>
    setValue((previous) => ({ ...previous, ...changes }));
  return (
    <Panel>
      <Copy title>{job ? 'Designer settings' : 'Your Deck designer'}</Copy>
      <Copy muted>
        Save your sources, study your taste, and review a first design before turning on the
        schedule.
      </Copy>
      <Field label="Name" value={value.name} onChangeText={(name) => patch({ name })} />
      <Copy muted>Repository</Copy>
      <View style={row}>
        {repos.map((repo) => (
          <Action
            key={repo.id}
            label={repo.id}
            secondary
            selected={repo.id === value.repoId}
            onPress={() => patch({ repoId: repo.id })}
          />
        ))}
      </View>
      {!repos.length && (
        <Field
          label="Repository ID"
          value={value.repoId}
          autoCapitalize="none"
          onChangeText={(repoId) => patch({ repoId })}
        />
      )}
      <Field
        label="Pinterest board link"
        placeholder="https://www.pinterest.com/you/board/"
        value={value.pinterestUrl}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(pinterestUrl) => patch({ pinterestUrl })}
      />
      <Field
        label="Figma file link"
        placeholder="https://www.figma.com/design/…"
        value={value.figmaUrl}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(figmaUrl) => patch({ figmaUrl })}
      />
      <Copy muted>
        {state.snapshot?.connections.figma
          ? 'Figma connection configured on your computer. The first run checks access.'
          : 'Figma setup is needed on your computer. Follow docs/deck-designer.md in the repo before the first design run.'}
      </Copy>
      <Field
        label="Design brief"
        multiline
        value={value.brief}
        onChangeText={(brief) => patch({ brief })}
      />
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
        label="Maximum directions · 1–3"
        value={String(value.maxDirections)}
        keyboardType="number-pad"
        onChangeText={(text) => patch({ maxDirections: Number(text) })}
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
      <ScheduleFields value={value.schedule} onChange={(schedule) => patch({ schedule })} />
      <View style={{ ...row, alignItems: 'center' }}>
        <Switch
          accessibilityLabel="Run once after a missed schedule"
          value={value.catchUp === 'once'}
          onValueChange={(enabled) => patch({ catchUp: enabled ? 'once' : 'skip' })}
        />
        <Copy>Run once after a missed schedule</Copy>
      </View>
      <View style={row}>
        <Action
          label={state.saving ? 'Saving…' : 'Save designer'}
          disabled={state.saving}
          onPress={() => {
            const parsed = DeckDesignerInputSchema.safeParse(value);
            if (!parsed.success) {
              Alert.alert(
                'Check designer settings',
                parsed.error.issues
                  .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
                  .join('\n')
              );
              return;
            }
            void state
              .command({ action: 'save', jobId: job?.id, input: parsed.data })
              .then(close)
              .catch((error) => Alert.alert('Could not save designer', error.message));
          }}
        />
        <Action label="Cancel" secondary onPress={close} />
      </View>
    </Panel>
  );
}
