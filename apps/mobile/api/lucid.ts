import { apiClient } from './client';
import type { LucidInvocation } from '@lucidity/shared';

export const lucidApi = {
  get: (id: string) => apiClient<{ invocation: LucidInvocation; response: string | null }>(`/api/lucid/invocations/${id}`),
  share: (id: string, content: string) =>
    apiClient<{ invocation: LucidInvocation }>(`/api/lucid/invocations/${id}`, {
      method: 'POST', body: JSON.stringify({ action: 'share', content }),
    }),
  identity: () => apiClient<{ available: boolean }>('/api/lucid/identity'),
  stop: (id: string) =>
    apiClient<{ invocation: LucidInvocation }>(`/api/lucid/invocations/${id}`, {
      method: 'POST',
      body: JSON.stringify({ action: 'stop' }),
    }),
};
