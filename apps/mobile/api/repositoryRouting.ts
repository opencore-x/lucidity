import { apiClient } from './client';
import {
  ROUTING_CONSENT_VERSION,
  type InvocationRouting,
  type LucidInvocation,
} from '@lucidity/shared';
export const repositoryRoutingApi = {
  get: (id: string) =>
    apiClient<{
      invocation: LucidInvocation;
      routing: InvocationRouting | null;
    }>(`/api/repository-routing/${id}`),
  consent: () =>
    apiClient<{ granted: boolean }>('/api/repository-routing/consent'),
  setConsent: (granted: boolean) =>
    apiClient('/api/repository-routing/consent', {
      method: 'POST',
      body: JSON.stringify({ granted, version: ROUTING_CONSENT_VERSION }),
    }),
  change: (
    id: string,
    body: {
      commandId: string;
      revision: number;
      repositoryId?: string;
      reason: string;
    },
  ) =>
    apiClient(`/api/repository-routing/${id}/change`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
