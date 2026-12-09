import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import type { WebhookAutomation } from '@lucidity/shared';
import { ApiError, apiClient } from './client';

const path = '/api/webhook-automations';
export const webhookAutomationsKey = ['webhook-automations'] as const;

export const webhookAutomationsApi = {
  list: () => apiClient<WebhookAutomation[]>(path),
  setSecret: (id: string, secret: string) =>
    apiClient<WebhookAutomation>(`${path}/${id}/secret`, {
      method: 'PUT',
      body: JSON.stringify({ secret }),
    }),
  update: (
    id: string,
    patch: Partial<Pick<WebhookAutomation, 'enabled' | 'push'>>,
  ) =>
    apiClient<WebhookAutomation>(`${path}/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
};

export function useWebhookAutomations(enabled = true) {
  const query = useQuery({
    queryKey: webhookAutomationsKey,
    enabled,
    queryFn: webhookAutomationsApi.list,
    retry: (count, error) => !isUnsupported(error) && count < 1,
  });
  const { refetch } = query;
  useFocusEffect(
    useCallback(() => {
      if (enabled) void refetch({ cancelRefetch: false });
    }, [enabled, refetch]),
  );
  return { ...query, showError: query.isError && !isUnsupported(query.error) };
}

function isUnsupported(error: unknown) {
  return error instanceof ApiError && error.status === 404;
}

export function webhookStatus(rule: WebhookAutomation) {
  if (!rule.hasSecret) return 'Needs signing secret';
  if (!rule.verifiedAt) return 'Awaiting signed test';
  return rule.enabled ? 'Enabled' : 'Paused';
}
