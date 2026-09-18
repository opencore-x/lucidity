import type {
  JournalMigrationApi,
  JournalStorageStatus,
  TaskProposalPayload,
} from '@lucidity/shared';
import { apiClient } from './client';
const root = '/api/journal/storage';
export const journalStorageApi = {
  status: () => apiClient<JournalStorageStatus>(root),
  begin: () => apiClient<JournalStorageStatus>(root + '/begin', { method: 'POST' }),
  page: (entity, migrationId, after) =>
    apiClient(
      root + '/export?' + new URLSearchParams({ entity, migrationId, ...(after ? { after } : {}) })
    ),
  manifest: () => apiClient(root + '/manifest'),
  complete: (receipt) =>
    apiClient<JournalStorageStatus>(root + '/complete', {
      method: 'POST',
      body: JSON.stringify(receipt),
    }),
} satisfies JournalMigrationApi & { status(): Promise<JournalStorageStatus> };
export const publishJournalTask = (proposalId: string, task: TaskProposalPayload) =>
  apiClient<{ id: string }>(root + '/publish-task', {
    method: 'POST',
    body: JSON.stringify({ proposalId, task }),
  });
export const removeHostedJournalOriginals = (receipt: {
  migrationId: string;
  vaultDigest: string;
}) =>
  apiClient<JournalStorageStatus>(root + '/remove-originals', {
    method: 'POST',
    body: JSON.stringify({ ...receipt, confirmed: true }),
  });
