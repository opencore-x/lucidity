import { createHash } from 'node:crypto';
import { automationApprovalContent, AutomationPlanSchema } from '@lucidity/shared';
import { z } from 'zod';

/** What the review showed. The hash is made from this, so only what was on screen is approved. */
export const ApproveAutomationSchema = z.object({
  jobId: z.string().min(1).max(120),
  brief: z.string().max(8000),
  sources: z.array(z.string()).max(12),
  repoId: z.string().max(120).optional(),
  plan: AutomationPlanSchema,
  enable: z.boolean(),
}).strict();

type Session = { credential: string | undefined };

export async function postAutomationGrant(apiUrl: string, session: () => Session, input: unknown, request = fetch) {
  const { jobId, brief, sources, repoId, plan, enable } = ApproveAutomationSchema.parse(input);
  const hash = createHash('sha256').update(automationApprovalContent({ brief, sources, repoId }, plan)).digest('hex');
  const { credential } = session();
  if (!credential) throw Error('Sign in to approve automations.');
  const response = await request(new URL('/api/automation-approvals', apiUrl), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jobId, hash }),
  });
  if (response.status === 404) throw Error('Approval needs a newer version of the Lucidity service.');
  if (!response.ok) throw Error('Lucidity did not accept this approval. Sign in again and retry.');
  return { jobId, hash, enable };
}
