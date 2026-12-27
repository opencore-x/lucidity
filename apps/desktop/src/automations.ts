import { CreateWebhookAutomationSchema, isSystemAutomation, type AutomationJob, type AutomationRun, type AutomationSnapshot } from '@lucidity/shared';
import { z } from 'zod';

export interface AutomationJobRow {
  id: string;
  name: string;
  status: string;
  latestRun?: string;
  /** It has a script, computer readings or an end, which open a review instead of a question. */
  plan?: boolean;
  /** A custom automation, so a chat can be chosen for its results. */
  custom?: boolean;
}

export interface AutomationChatOption {
  repoId: string;
  workerId?: string;
  name: string;
}

export interface AutomationPlanView {
  job: AutomationJob;
  /** Newest first. Only the latest result is complete; older ones can be shortened. */
  runs: AutomationRun[];
}

export function automationJobRows(snapshot: AutomationSnapshot, now = Date.now()): AutomationJobRow[] {
  return snapshot.jobs.filter(job => !isSystemAutomation(job.id)).map(job => {
    const pending = snapshot.pendingRuns.filter(run => run.jobId === job.id);
    const latest = snapshot.runs.find(run => run.jobId === job.id);
    const status = pending.some(run => run.status === 'running') ? 'Running'
      : job.planState?.needsApproval ? 'Needs approval'
      : pending.some(run => run.status === 'needs_review') ? 'Needs review'
      : pending.some(run => run.status === 'failed') ? 'Failed'
      : pending.some(run => run.status === 'interrupted') ? 'Interrupted'
      : job.series?.endedAt ? 'Finished'
      : job.enabled && job.planState?.problem ? 'Check failed'
      : job.schedule.frequency === 'manual' && !job.plan?.triggers?.length ? 'Manual'
      : !job.enabled || (job.pausedUntil && Date.parse(job.pausedUntil) > now) ? 'Paused'
      : !snapshot.scheduledWork ? 'Schedule off' : job.schedule.frequency === 'manual' ? 'Watching' : 'Scheduled';
    return { id: job.id, name: job.name, status, latestRun: latest?.startedAt, ...(job.plan ? { plan: true } : {}),
      ...(job.input?.workflow === 'agent' ? { custom: true } : {}) };
  });
}

export const WebhookChatContextSchema = z.object({
  id: z.uuid(), eventType: CreateWebhookAutomationSchema.shape.eventType,
  enabled: z.boolean(), hasSecret: z.boolean(), push: z.boolean(),
  verifiedAt: z.iso.datetime().nullable(), lastDeliveryAt: z.iso.datetime().nullable(),
});
export type WebhookChatContext = z.infer<typeof WebhookChatContextSchema>;
const WebhookRowSchema = WebhookChatContextSchema.extend({ name: z.string() });
export type WebhookRow = z.infer<typeof WebhookRowSchema>;

export function webhookStatus(rule: WebhookRow) {
  return !rule.hasSecret ? 'Needs secret' : !rule.verifiedAt ? 'Awaiting test' : rule.enabled ? 'Enabled' : 'Paused';
}
type Session = { accountId: string; credential: string };

export async function readWebhookRows(apiUrl: string, session: () => Session | undefined, request = fetch): Promise<WebhookRow[]> {
  const saved = session();
  if (!saved) throw Error('Sign in to view webhook automations.');
  const response = await request(new URL('/api/webhook-automations', apiUrl), {
    headers: { Authorization: `Bearer ${saved.credential}` }, redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  const result: unknown = await response.json().catch(() => null);
  const current = session();
  if (current?.accountId !== saved.accountId || current?.credential !== saved.credential)
    throw Error('Account changed. Reopen Automations to continue.');
  if (response.status === 404) throw Error('Webhooks are unavailable on this version of the Lucidity API.');
  if (!response.ok) throw Error('Could not load webhook automations.');
  return z.array(WebhookRowSchema).parse(result);
}
