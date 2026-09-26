import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';

export function registerTaskOccurrenceTools(server: McpServer) {
  server.tool('list_task_occurrences',
    'Read dated occurrences and completion/skip history. Use the occurrence ID for edits or completion; the task UUID and project number remain stable.',
    { task_id: z.string().uuid(), offset: z.number().int().min(0).optional() },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ task_id, offset }) => ({ content: [{ type: 'text' as const,
      text: JSON.stringify(await apiRequest(`/api/tasks/${task_id}/occurrences?offset=${offset ?? 0}`)),
    }] }),
  );
  server.tool('update_task_occurrence',
    'Set one occurrence to completed, skipped or pending (Undo), or change only its due date. Retries with the same ID and state are safe. Use update_task for this-and-future schedule edits or recurring_frequency=null to stop repeating. A saved reminder is not proof of device delivery.',
    { task_id: z.string().uuid(), occurrence_id: z.string().uuid(),
      state: z.enum(['pending', 'completed', 'skipped']).optional(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ task_id, occurrence_id, state, due_date }) => ({ content: [{ type: 'text' as const,
      text: JSON.stringify(await apiRequest(`/api/tasks/${task_id}/occurrences/${occurrence_id}`, {
        method: 'PATCH', body: JSON.stringify({ state, dueDate: due_date }),
      })),
    }] }),
  );
}
