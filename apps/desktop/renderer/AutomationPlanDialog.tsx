import { useCallback, useEffect, useState } from 'react';
import { AUTOMATION_DATA_LABELS, isSupportedPlan, planNeedsApproval, type AutomationAction, type AutomationChat, type AutomationJob,
  type AutomationRun, type AutomationTrigger } from '@lucidity/shared';
import type { AutomationChatOption, AutomationPlanView } from '../src/automations';
import { api, errorText } from './api';
import { MessageMarkdown } from './MessageMarkdown';
import { Modal } from './ui';

const ignoreFileLink = () => {};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const RUNTIMES: Record<string, string> = { node: 'Node.js', shell: 'Shell', python: 'Python' };

const when = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const every = (minutes: number) => minutes % 60 ? `${minutes} minutes` : minutes === 60 ? 'hour' : `${minutes / 60} hours`;

/** A project by its name, or by its ID when the name cannot be read. */
type ProjectLabel = (id: string) => string;

function triggerText(trigger: AutomationTrigger, project: ProjectLabel) {
  const what = trigger.kind === 'disk-below' ? `Free disk space drops below ${trigger.gigabytes} GB`
    : trigger.kind === 'connection-down' ? `The internet has been down for ${trigger.minutes} minutes. It runs once the computer is back online`
    : trigger.kind === 'release' ? `A release is published on GitHub in ${trigger.repository}`
    : trigger.projectId ? `A task in ${project(trigger.projectId)} is overdue` : 'A task is overdue';
  return `${what} (at most once every ${every(trigger.cooldownMinutes)})`;
}

function actionText(action: AutomationAction, project: ProjectLabel) {
  const count = (one: string, many: string) => action.limit === 1 ? `one ${one}` : `up to ${action.limit} ${many}`;
  if (action.kind === 'create-task')
    return `Create ${count('task', 'tasks')} a run in ${action.projectId ? project(action.projectId) : 'the Inbox'}`;
  if (action.kind === 'add-note') return `Add ${count('note', 'notes')} a run in the ${action.folder} notes folder`;
  if (action.kind === 'draft-email')
    return `Save ${count('email draft', 'email drafts')} a run in the ${action.folder} notes folder${action.to.length ? `, addressed to ${action.to.join(', ')}` : ''}. Nothing is sent`;
  return `Open ${count('draft pull request', 'draft pull requests')} a run in ${action.repoId.split(/[\\/]/).filter(Boolean).at(-1) ?? action.repoId}, changing only files under ${action.folder}. Nothing is merged`;
}

const chatKey = (chat?: AutomationChat) => chat ? `${chat.repoId}|${chat.workerId ?? ''}` : '';

function scheduleText({ schedule, plan }: AutomationJob) {
  const often = schedule.frequency === 'manual' ? plan?.triggers?.length ? 'No set time' : 'Only when you run it'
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
  const [chats, setChats] = useState<AutomationChatOption[]>([]);
  const load = useCallback(async () => {
    if (!api) return;
    setView(await api.request('automationPlan', { jobId }));
  }, [jobId]);
  useEffect(() => {
    void load().catch(cause => setError(errorText(cause)));
    void api?.request('automationChats', undefined).then(setChats, cause => setError(errorText(cause)));
  }, [load]);

  const job = view?.job;
  const input = job?.input?.workflow === 'agent' ? job.input : undefined;
  const plan = job?.plan;
  const supported = !plan || isSupportedPlan(plan);
  const needsApproval = !!job?.planState?.needsApproval;
  const triggers = (supported ? plan?.triggers ?? [] : []) as AutomationTrigger[];
  const actions = (supported ? plan?.actions ?? [] : []) as AutomationAction[];
  const turnsOn = !!job && !job.enabled && (job.schedule.frequency !== 'manual' || !!triggers.length);
  const chat = plan?.chat as AutomationChat | undefined;
  const namesProjects = triggers.some(trigger => trigger.kind === 'task-overdue' && !!trigger.projectId) ||
    actions.some(action => action.kind === 'create-task' && !!action.projectId);
  const [projects, setProjects] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!namesProjects) return;
    void api?.request('taskProjects', undefined).then(
      items => setProjects(new Map(items.map(item => [item.id, item.name]))), () => {});
  }, [namesProjects]);
  const project: ProjectLabel = id => projects.has(id) ? `the project “${projects.get(id)}”` : `project ${id}`;
  const approvable = needsApproval && supported;
  const chatName = chats.find(option => chatKey(option) === chatKey(chat))?.name ?? (chat && 'A chat that is not open here');

  async function chooseChat(key: string) {
    if (!api) return;
    const option = chats.find(entry => chatKey(entry) === key);
    setBusy(true);
    setError('');
    try {
      await api.request('automationSetChat', { jobId,
        chat: option ? { repoId: option.repoId, ...(option.workerId ? { workerId: option.workerId } : {}) } : null });
      onChanged();
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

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
    footer={approvable && <>
      {error && <p role="alert" className="automation-plan-error">{error}</p>}
      <button type="button" className="primary-button" disabled={busy || !online} onClick={() => void approve()}>
        {busy ? 'Approving…' : turnsOn ? 'Approve and turn on' : 'Approve'}
      </button>
    </>}>
    {error && !approvable && <p role="alert" className="automation-plan-error">{error}</p>}
    {!job && !error && <p role="status">Loading…</p>}
    {job && input && <>
      <p className="automation-plan-schedule">{scheduleText(job)}. {endText(job)}</p>
      {!supported && <p role="alert" className="automation-plan-error">This automation uses something this version of Lucidity cannot show. Update Lucidity to review it.</p>}
      {job.planState?.problem && <p role="alert" className="automation-plan-error">{job.planState.problem}</p>}
      {!!triggers.length && <section aria-label="Starts when">
        <h3>Starts when</h3>
        <ul>{triggers.map((trigger, index) => <li key={index}>{triggerText(trigger, project)}</li>)}</ul>
      </section>}
      {plan && supported && planNeedsApproval(plan) && <section aria-label="What it may do">
        <h3>What it may do</h3>
        <ul>
          {plan.data.map(kind => <li key={kind}>Read: {AUTOMATION_DATA_LABELS[kind as keyof typeof AUTOMATION_DATA_LABELS] ?? kind}</li>)}
          {input.sources.map(source => <li key={source}>Read: {source}</li>)}
          {input.repoId && <li>Repository: {input.repoId}</li>}
          {plan.script && <li>Run the {RUNTIMES[plan.script.runtime] ?? plan.script.runtime} script below, for at most {plan.script.timeoutSeconds} seconds</li>}
          {actions.map(action => <li key={action.kind}>{actionText(action, project)}</li>)}
          {chat && <li>Post each result in {chatName}</li>}
        </ul>
        {!!actions.length && <p className="automation-plan-note">Running it yourself performs these too.</p>}
        {plan.script && <>
          <pre tabIndex={0}>{plan.script.source}</pre>
          <p className="automation-plan-note">This is not a sandbox. The script runs on your computer as you, so it can read your files, use the network and run your tools.</p>
        </>}
        <h3>Instructions</h3>
        <p className="automation-plan-brief">{input.brief}</p>
        <p className="automation-plan-note">{needsApproval ? 'Nothing above happens until you approve it. Any change asks again.'
          : job.planState?.approvedAt && `Approved ${when(job.planState.approvedAt)}. Any change asks again.`}</p>
      </section>}
      <label className="automation-plan-chat">Post results in
        <select value={chatKey(chat)} disabled={busy || !online || !supported} onChange={event => void chooseChat(event.currentTarget.value)}>
          <option value="">Automations only</option>
          {chat && !chats.some(option => chatKey(option) === chatKey(chat)) && <option value={chatKey(chat)}>{chatName}</option>}
          {chats.map(option => <option key={chatKey(option)} value={chatKey(option)}>{option.name}</option>)}
        </select>
      </label>
      {chat && <p className="automation-plan-note">A post is marked as coming from this automation. It is not a message from you and does not start a reply.</p>}
      <section aria-label="Results">
        <h3>Results</h3>
        {!view.runs.length && <p className="automation-plan-note">No runs yet.</p>}
        {view.runs.map((run, index) => <details key={run.id} open={index === 0}>
          <summary>{runTitle(run)}</summary>
          {run.error && <p className="automation-plan-error">{run.error}</p>}
          {run.event && <p className="automation-plan-note">Started because: {run.event.summary}</p>}
          <MessageMarkdown text={run.summary} workspacePath="" onOpenFile={ignoreFileLink} onError={setError} />
          {run.chatPost && <p className="automation-plan-note">{run.chatPost.status === 'posted' ? 'Posted in the chat.'
            : run.chatPost.status === 'waiting' ? `Waiting for the chat. ${run.chatPost.detail ?? ''}`
            : `Not posted in the chat. ${run.chatPost.detail ?? ''}`}</p>}
        </details>)}
      </section>
    </>}
  </Modal>;
}
