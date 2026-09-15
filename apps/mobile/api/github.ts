import { GitHubContributionsResponseSchema } from '@lucidity/shared';
import { apiClient } from './client';

export const githubApi = {
  reconnected: () => apiClient<void>('/api/github/reconnected', { method: 'POST' }),
  contributions: async (signal?: AbortSignal) =>
    GitHubContributionsResponseSchema.parse(
      await apiClient<unknown>('/api/github/contributions', { signal })
    ),
};
