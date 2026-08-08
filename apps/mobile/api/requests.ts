import { apiClient } from './client';
import type { RequestWithTask, CreateRequest, UpdateRequest } from '@lucidity/shared';

export const requestsApi = {
  /** The org's queue, newest first. Refused outright for a guest. */
  list: (organizationId: string) =>
    apiClient<RequestWithTask[]>(`/api/requests?organizationId=${organizationId}`),

  get: (id: string) => apiClient<RequestWithTask>(`/api/requests/${id}`),

  create: (data: CreateRequest) =>
    apiClient<RequestWithTask>('/api/requests', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: UpdateRequest) =>
    apiClient<RequestWithTask>(`/api/requests/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    apiClient<void>(`/api/requests/${id}`, { method: 'DELETE' }),
};
