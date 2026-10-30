import {
  GitHubConnectionSchema,
  GitHubConnectionStatusSchema,
  GitHubConnectStartSchema,
  GitHubContributionsResponseSchema,
} from '@lucidity/shared';
import { createGitHubCallbackCompleter } from '@/lib/auth/githubConnection';
import { apiClient } from './client';

export const githubApi = {
  connection: async (signal?: AbortSignal) =>
    GitHubConnectionStatusSchema.parse(
      await apiClient<unknown>('/api/github/connection', { signal })
    ),
  start: async () =>
    GitHubConnectStartSchema.parse(
      await apiClient<unknown>('/api/github/connect/start', { method: 'POST' })
    ),
  complete: async (data: { code: string; state: string }) =>
    GitHubConnectionSchema.parse(
      await apiClient<unknown>('/api/github/connect/complete', {
        method: 'POST',
        body: JSON.stringify(data),
      })
    ),
  contributions: async (signal?: AbortSignal, refresh = false) =>
    GitHubContributionsResponseSchema.parse(
      await apiClient<unknown>(`/api/github/contributions${refresh ? '?refresh=1' : ''}`, { signal })
    ),
};

export const completeGitHubCallback = createGitHubCallbackCompleter(githubApi.complete);
