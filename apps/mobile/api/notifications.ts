import { apiClient } from './client';
import type { Notification } from '@lucidity/shared';

export const notificationsApi = {
  list: (before?: string) =>
    apiClient<Notification[]>(
      before ? `/api/notifications?before=${before}` : '/api/notifications',
    ),

  /** Just the number — this runs on every foreground, so it doesn't fetch the list. */
  unread: () => apiClient<{ unread: number }>('/api/notifications/unread'),

  /** Omit `ids` to mark everything read. */
  markRead: (ids?: string[]) =>
    apiClient<{ unread: number }>('/api/notifications/read', {
      method: 'PATCH',
      body: JSON.stringify(ids ? { ids } : {}),
    }),

  markCommentRead: (commentId: string) =>
    apiClient<{ unread: number }>('/api/notifications/read', {
      method: 'PATCH', body: JSON.stringify({ commentId }),
    }),

  markUnread: (id: string) =>
    apiClient<{ unread: number }>('/api/notifications/read', {
      method: 'PATCH', body: JSON.stringify({ ids: [id], read: false }),
    }),

  delete: (id: string) =>
    apiClient<void>(`/api/notifications/${id}`, { method: 'DELETE' }),
};
