import { apiClient } from './client';
import type { Proposal, ProposalWithEvidence, ProposalStatus } from '@lucidity/shared';

/**
 * The review queue's wire.
 *
 * Note there is no "create" here. Proposals are made by the extractor on the Mac, never by
 * the phone — the phone's whole job in #370 is to say yes or no.
 */
export const proposalsApi = {
  list: (status: ProposalStatus | 'all' = 'pending') =>
    apiClient<ProposalWithEvidence[]>(`/api/proposals?status=${status}`),

  /** `payload` overrides what was proposed — an edit is an accept of something adjusted. */
  accept: (id: string, payload?: unknown) =>
    apiClient<Proposal>(`/api/proposals/${encodeURIComponent(id)}/accept`, {
      method: 'POST',
      body: JSON.stringify(payload ? { payload } : {}),
    }),

  reject: (id: string, reason?: string) =>
    apiClient<Proposal>(`/api/proposals/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
};

export type { Proposal, ProposalWithEvidence };
