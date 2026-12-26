import { createHash } from 'node:crypto';
import {
  automationApprovalContent,
  isDesignerInput,
  type AutomationInput,
  type AutomationPlan,
} from '@lucidity/shared';
import type { AutomationStore } from './store.js';

const BUCKET = 'automation-approvals';
export interface Approval {
  hash: string;
  approvedAt: string;
}

export function planHash(input: AutomationInput, plan: AutomationPlan): string {
  if (isDesignerInput(input)) throw new Error('UI designer automations cannot run scripts.');
  return createHash('sha256').update(automationApprovalContent(input, plan)).digest('hex');
}

export const readApproval = (store: AutomationStore, jobId: string) =>
  store.runtime.get<Approval>(BUCKET, jobId);
export const saveApproval = (store: AutomationStore, jobId: string, approval: Approval) =>
  store.runtime.set(BUCKET, jobId, approval);
export const clearApproval = (store: AutomationStore, jobId: string) =>
  store.runtime.delete(BUCKET, jobId);

export function isApproved(
  store: AutomationStore,
  jobId: string,
  input: AutomationInput,
  plan: AutomationPlan,
) {
  return readApproval(store, jobId)?.hash === planHash(input, plan);
}

/**
 * Collects the grant a person posted from their app. The answer comes from the API over the
 * computer's own connection to it, so a caller of this daemon cannot supply it.
 */
export function createGrantCollector(
  config: { apiUrl: string; apiKey: string },
  request: typeof fetch = fetch,
) {
  return async (jobId: string, hash: string): Promise<boolean> => {
    const response = await request(new URL('/api/automation-approvals/consume', config.apiUrl), {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId, hash }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404)
      throw new Error('The Lucidity service needs an update before automations can be approved.');
    if (!response.ok) throw new Error('Could not check the approval with Lucidity. Try again.');
    return ((await response.json()) as { approved?: unknown }).approved === true;
  };
}
