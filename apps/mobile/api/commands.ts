import { apiClient } from './client';
import type { CommandRequest, CommandResponse } from '@lucidity/shared';

export const commandsApi = {
  run: (request: CommandRequest) =>
    apiClient<CommandResponse>('/api/commands', { method: 'POST', body: JSON.stringify({ ...request, supportsRecurringReminders: true }) }),
};
