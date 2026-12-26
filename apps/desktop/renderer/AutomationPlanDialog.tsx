import { useCallback, useEffect, useState } from 'react';
import { AUTOMATION_DATA_LABELS, planNeedsApproval, type AutomationJob, type AutomationRun } from '@lucidity/shared';
import type { AutomationPlanView } from '../src/automations';
import { api, errorText } from './api';
import { MessageMarkdown } from './MessageMarkdown';
import { Modal } from './ui';

const ignoreFileLink = () => {};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const RUNTIMES: Record<string, string> = { node: 'Node.js', shell: 'Shell', python: 'Python' };

const when = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function scheduleText({ schedule }: AutomationJob) {
  const often = schedule.frequency === 'manual' ? 'Only when you run it'
    : schedule.frequency === 'interval' ? `Every ${schedule.everyHours} hours`
    : schedule.frequency === 'weekly' ? `Every ${DAYS[schedule.dayOfWeek]} at ${schedule.time}`
    : schedule.frequency === 'monthly' ? `Monthly on day ${schedule.dayOfMonth ?? 1} at ${schedule.time}`
    : `${schedule.frequency === 'weekdays' ? 'Weekdays' : 'Daily'} at ${schedule.time}`;
  return schedule.frequency === 'manual' ? often : `${often} (${schedule.timezone})`;
}

function endText(job: AutomationJob) {
  if (job.series?.endedAt) return `Finished ${when(job.series.endedAt)}.`;
  const limits = [
    job.plan?.maxRuns && `after ${job.plan.maxRuns} scheduled runs`,
    job.plan?.until && `on ${when(job.plan.until)}`,
  ].filter(Boolean);
  return limits.length ? `Ends ${limits.join(' or ')}, with a verdict.` : undefined;
}

const runTitle = (run: AutomationRun) => [
  when(run.startedAt),
  run.series?.final ? 'Verdict' : run.series && run.trigger !== 'manual' ? `Run ${run.series.index}` : run.trigger === 'manual' ? 'Trial' : undefined,
  run.status === 'completed' ? undefined : run.status.replace('_', ' '),
].filter(Boolean).join(' · ');

/** Shows exactly what an automation may run and read, takes the approval, and lists what it found. */
export function AutomationPlanDialog({ jobId, online, onChanged, onClose }: {
  jobId: string; online: boolean; onChanged: () => void; onClose: () => void;
}) {
  const [view, setView] = useState<AutomationPlanView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!api) return;
    setView(await api.request('automationPlan', { jobId }));
  }, [jobId]);
  useEffect(() => {
    void load().catch(cause => setError(errorText(cause)));
  }, [load]);

  const job = view?.job;
  const input = job?.input?.workflow === 'agent' ? job.input : undefined;
  const plan = job?.plan;
  const needsApproval = !!job?.planState?.needsApproval;
  const turnsOn = !!job && !job.enabled && job.schedule.frequency !== 'manual';

  async function approve() {
    if (!api || !input || !plan) return;
    setBusy(true);
    setError('');
    try {
      await api.request('automationApprove', { jobId, brief: input.brief, sources: input.sources, repoId: input.repoId, plan, enable: turnsOn });
      onChanged();
      await load();
    } catch (cause) {
      setError(errorText(cause));
      await load().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={job?.name ?? 'Automation'} className="automation-plan" onClose={onClose}
    footer={needsApproval && <button type="button" className="primary-button" disabled={busy || !online} onClick={() => void approve()}>
      {busy ? 'Approving…' : turnsOn ? 'Approve and turn on' : 'Approve'}
    </button>}>
    {error && <p role="alert" className="automation-plan-error">{error}</p>}
    {!job && !error && <p role="status">Loading…</p>}
    {job && input && plan && <>
      <p className="automation-plan-schedule">{scheduleText(job)}. {endText(job)}</p>
      {planNeedsApproval(plan) && <section aria-label="What it may do">
        <h3>What it may do</h3>
        <ul>
          {plan.data.map(kind => <li key={kind}>Read: {AUTOMATION_DATA_LABELS[kind as keyof typeof AUTOMATION_DATA_LABELS] ?? kind}</li>)}
          {input.sources.map(source => <li key={source}>Read: {source}</li>)}
          {input.repoId && <li>Repository: {input.repoId}</li>}
          {plan.script && <li>Run the {RUNTIMES[plan.script.runtime] ?? plan.script.runtime} script below, for at most {plan.script.timeoutSeconds} seconds</li>}
        </ul>
        {plan.script && <>
          <pre tabIndex={0}>{plan.script.source}</pre>
          <p className="automation-plan-note">This is not a sandbox. The script runs on your computer as you, so it can read your files, use the network and run your tools.</p>
        </>}
        <h3>Instructions</h3>
        <p className="automation-plan-brief">{input.brief}</p>
        <p className="automation-plan-note">{needsApproval ? 'Nothing above happens until you approve it. Any change asks again.'
          : job.planState?.approvedAt && `Approved ${when(job.planState.approvedAt)}. Any change asks again.`}</p>
      </section>}
      <section aria-label="Results">
        <h3>Results</h3>
        {!view.runs.length && <p className="automation-plan-note">No runs yet.</p>}
        {view.runs.map((run, index) => <details key={run.id} open={index === 0}>
          <summary>{runTitle(run)}</summary>
          {run.error && <p className="automation-plan-error">{run.error}</p>}
          <MessageMarkdown text={run.summary} workspacePath="" onOpenFile={ignoreFileLink} onError={setError} />
        </details>)}
      </section>
    </>}
  </Modal>;
}
