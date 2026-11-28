import type { TaskProposalPayload } from '@lucidity/shared';
import { apiClient } from './client';
const root = '/api/journal/storage';
export const publishJournalTask = (proposalId: string, task: TaskProposalPayload) =>
  apiClient<{ id: string }>(root + '/publish-task', {
    method: 'POST',
    body: JSON.stringify({ proposalId, task }),
  });
