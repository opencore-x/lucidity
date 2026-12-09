import * as React from 'react';
import { View } from 'react-native';
import { useRouter, useLocalSearchParams, type Href } from 'expo-router';
import { isSystemAutomation, type AutomationJob } from '@lucidity/shared';
import { useAutomationStore } from '@/stores/automationStore';
import { useComputerAvailability } from '@/stores/computerStore';
import { AutomationChatAccess } from './AutomationChatAccess';
import { Action, Copy, Page, Panel, row, scheduleLabel, runRoute, jobRoute } from './controls';
import { useWebhookAutomations, webhookStatus } from '@/api/webhookAutomations';

export default function AutomationsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ view?: string }>();
  const state = useAutomationStore();
  const availability = useComputerAvailability('automation');
  const [tab, setTab] = React.useState<'automations' | 'history'>(
    params.view === 'history' ? 'history' : 'automations'
  );
  const webhooks = useWebhookAutomations(tab === 'automations');
  const [systemOpen, setSystemOpen] = React.useState(false);
  const snapshot = state.snapshot;
  const attention = snapshot?.pendingRuns.filter((run) => run.status !== 'running') ?? [];
  const running = snapshot?.pendingRuns.filter((run) => run.status === 'running') ?? [];
  const jobs = snapshot?.jobs.filter((job) => !isSystemAutomation(job.id)) ?? [];
  const system = snapshot?.jobs.filter((job) => isSystemAutomation(job.id)) ?? [];
  const jobCard = (job: AutomationJob) => {
    const last = snapshot?.runs.find((run) => run.jobId === job.id);
    const paused = !job.enabled || (!!job.pausedUntil && Date.parse(job.pausedUntil) > Date.parse(state.updatedAt ?? job.updatedAt));
    return (
      <Panel key={job.id}>
        <Copy title>{job.name}</Copy>
        <Copy muted>{scheduleLabel(job.schedule)}</Copy>
        <Copy muted>
          {job.schedule.frequency === 'manual'
            ? 'Runs when you ask'
            : paused
              ? 'Paused'
              : job.nextRunAt
                ? `Next · ${new Date(job.nextRunAt).toLocaleString()}`
                : 'No next run'}
        </Copy>
        {last && (
          <Copy muted>
            Last run · {last.status.replaceAll('_', ' ')} ·{' '}
            {new Date(last.startedAt).toLocaleString()}
          </Copy>
        )}
        <Action label="Open automation" secondary onPress={() => router.push(jobRoute(job.id))} />
      </Panel>
    );
  };
  return (
    <Page title="Automations" refreshExtra={tab === 'automations' ? webhooks.refetch : undefined}>
      <Panel>
        <Copy title>Work to come back to</Copy>
        <Copy muted>Let Lucid prepare something useful, then review it here.</Copy>
        <Copy muted>
          Scheduled jobs run on {snapshot?.computerName ?? 'your paired computer'} while it’s awake and connected.
        </Copy>
        <Action
          label="Create automation"
          disabled={!availability.canSend || state.saving}
          onPress={() => router.push('/automation-create' as Href)}
        />
        {snapshot && !snapshot.scheduledWork && (
          <Copy muted>
            Scheduled AI work is off on this computer. Manual runs are still available.
          </Copy>
        )}
      </Panel>
      <View style={row}>
        <Action
          label="Your automations"
          secondary
          selected={tab === 'automations'}
          onPress={() => setTab('automations')}
        />
        <Action
          label="History"
          secondary
          selected={tab === 'history'}
          onPress={() => setTab('history')}
        />
      </View>
      {tab === 'automations' ? (
        <>
          <Copy title>Needs attention{attention.length ? ` · ${attention.length}` : ''}</Copy>
          {!attention.length && <Copy muted>No results waiting for you.</Copy>}
          {attention.map((run) => (
            <Panel key={run.id}>
              <Copy title>{run.jobName}</Copy>
              <Copy muted>
                {run.status === 'needs_review'
                  ? 'Ready to review'
                  : run.status === 'failed'
                    ? 'Run failed'
                    : 'Run interrupted'}{' '}
                · {new Date(run.startedAt).toLocaleString()}
              </Copy>
              <Action
                label={run.status === 'needs_review' ? 'Review result' : 'See what happened'}
                onPress={() => router.push(runRoute(run.id))}
              />
            </Panel>
          ))}
          {running.length > 0 && <Copy title>Running now</Copy>}
          {running.map((run) => (
            <Action
              key={run.id}
              label={`${run.jobName} · View progress`}
              secondary
              onPress={() => router.push(runRoute(run.id))}
            />
          ))}
          <Copy title>Your automations</Copy>
          {!jobs.length && (
            <Copy muted>
              Start with an idea or choose a template. Try it once before turning on a schedule.
            </Copy>
          )}
          {jobs.map(jobCard)}
          {!!webhooks.data?.length && <Copy title>Webhook automations</Copy>}
          {webhooks.data?.map(rule => (
            <Action key={rule.id} label={`${rule.name} · ${webhookStatus(rule)}`} secondary
              onPress={() => router.push({ pathname: '/automation-webhook/[id]', params: { id: rule.id } } as Href)} />
          ))}
          {webhooks.showError && <Action label="Retry loading webhook automations" secondary onPress={() => void webhooks.refetch()} />}
          {!!system.length && (
            <Action
              label={`${systemOpen ? 'Hide' : 'Show'} system maintenance · ${system.length}`}
              secondary
              onPress={() => setSystemOpen(!systemOpen)}
            />
          )}
          {systemOpen && system.map(jobCard)}
          <AutomationChatAccess />
        </>
      ) : (
        <>
          {!snapshot?.runs.length && (
            <Copy muted>Your completed, skipped and failed runs will appear here.</Copy>
          )}
          {snapshot?.runs.map((run) => (
            <Panel key={run.id}>
              <Copy title>{run.jobName}</Copy>
              <Copy muted>
                {run.status.replaceAll('_', ' ')} · {new Date(run.startedAt).toLocaleString()}
              </Copy>
              <Copy>{(run.error ?? run.summary).slice(0, 240)}</Copy>
              <Action label="Open run" secondary onPress={() => router.push(runRoute(run.id))} />
            </Panel>
          ))}
          {snapshot?.nextBefore && (
            <Action
              label="Load older runs"
              secondary
              disabled={state.loading}
              onPress={() => void state.refresh({ before: snapshot.nextBefore })}
            />
          )}
        </>
      )}
    </Page>
  );
}
