import { apiClient } from './client';
import type { LucidInvocation } from '@lucidity/shared';

export const lucidApi = {
  identity: () => apiClient<{ available: boolean }>('/api/lucid/identity'),
  stop: (id: string) =>
    apiClient<{ invocation: LucidInvocation }>(`/api/lucid/invocations/${id}`, {
      method: 'POST',
      body: JSON.stringify({ action: 'stop' }),
    }),
};
