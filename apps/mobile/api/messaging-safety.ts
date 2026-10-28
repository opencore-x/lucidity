import type { MessageReportInput, MessagingSafetyState, ContentReportTarget, ContentReportInput, ContentReportPreview } from '@lucidity/shared';
import { apiClient } from './client';

const path = '/api/messaging-safety';
export const messagingSafetyApi = {
  preview: (target: ContentReportTarget) => apiClient<ContentReportPreview>(`${path}/content/${target.contentType}/${encodeURIComponent(target.contentId)}`),
  reportContent: (input: ContentReportInput) => apiClient<{ id: string; status: string }>(`${path}/content-reports`, { method: 'POST', body: JSON.stringify(input) }),
  state: (userId: string) => apiClient<MessagingSafetyState>(`${path}/users/${encodeURIComponent(userId)}`),
  blocks: () => apiClient<Array<{ userId: string; handle: string | null; name: string | null }>>(`${path}/blocks`),
  block: (userId: string) => apiClient<MessagingSafetyState>(`${path}/blocks/${encodeURIComponent(userId)}`, { method: 'PUT' }),
  unblock: (userId: string) => apiClient<void>(`${path}/blocks/${encodeURIComponent(userId)}`, { method: 'DELETE' }),
  report: (input: MessageReportInput) => apiClient<{ id: string; status: string }>(`${path}/reports`, { method: 'POST', body: JSON.stringify(input) }),
};
