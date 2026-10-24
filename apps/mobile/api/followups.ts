import { apiClient } from './client';
import type {
  LucidFollowup,
  LucidSource,
  SaveLucidFollowup,
} from '@lucidity/shared';
export type FollowupDetails = {
  followup: LucidFollowup;
  references: Array<{
    source: LucidSource;
    userId: string;
    name: string;
    handle: string | null;
    content: string;
  }>;
  deliveryEnabled: boolean;
};
export const followupsApi = {
  list: () => apiClient<LucidFollowup[]>('/api/lucid/followups'),
  get: (id: string) => apiClient<FollowupDetails>(`/api/lucid/followups/${id}`),
  save: (id: string, input: SaveLucidFollowup) =>
    apiClient<FollowupDetails>(`/api/lucid/followups/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  action: (
    id: string,
    input: {
      commandId: string;
      revision: number;
      action: 'cancel' | 'resolve';
    },
  ) =>
    apiClient<FollowupDetails>(`/api/lucid/followups/${id}`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
};
