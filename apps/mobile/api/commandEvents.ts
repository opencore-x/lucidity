import type { CommandEvent, UpdateCommandEvent } from '@lucidity/shared';
import { apiClient } from './client';

/**
 * What was said to Fast mode and Chat, for the review that looks for improvements. Never awaited
 * by anything the person is waiting on, and a failure to record is only a missing row.
 */
export const commandEventsApi = {
  record: (event: CommandEvent) => {
    void apiClient('/api/command-events', { method: 'POST', body: JSON.stringify(event) }).catch(() => {});
  },
  update: (id: string, change: UpdateCommandEvent) => {
    void apiClient(`/api/command-events/${id}`, { method: 'PATCH', body: JSON.stringify(change) }).catch(() => {});
  },
};
