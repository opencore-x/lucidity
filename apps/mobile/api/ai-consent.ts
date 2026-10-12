import type { AiConsent } from '@lucidity/shared';
import { apiClient } from './client';

const path = '/api/smart-capture/consent';
export const aiConsentApi = {
  get: () => apiClient<AiConsent>(path),
  set: (granted: boolean) => apiClient<AiConsent>(path, { method: 'PUT', body: JSON.stringify({ granted }) }),
};
