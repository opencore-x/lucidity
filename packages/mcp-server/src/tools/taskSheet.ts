import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';

const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
const result = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });

export function registerTaskSheetTools(server: McpServer) {
  server.tool('list_task_assignees',
    'List eligible assignees for a task, with IDs and handles. Includes the project owner, explicit members and active non-guest organization members. Public visibility alone does not grant roster access.',
    { task_id: z.string().uuid() }, read,
    async ({ task_id }) => result(await apiRequest(`/api/tasks/${task_id}/assignees`)),
  );
  server.tool('reorder_tasks',
    'Set the manual order of tasks or sibling subtasks. Supply their IDs in the desired order. A partial update is reported as an error; refresh before retrying.',
    { task_ids: z.array(z.string().uuid()).min(1).max(200).refine(ids => new Set(ids).size === ids.length, 'Task IDs must be unique') },
    { ...write, idempotentHint: true },
    async ({ task_ids }) => {
      const response = await apiRequest<{ updated: number }>('/api/tasks/reorder', {
        method: 'PATCH', body: JSON.stringify({ taskIds: task_ids }),
      });
      if (response.updated !== task_ids.length)
        return { ...result({ ...response, error: 'Some tasks were not reordered. Refresh task access and order before retrying.' }), isError: true };
      return result(response);
    },
  );
  server.tool('get_task_suggestions',
    'Read Smart Capture project/date suggestions and duplicate references. These are private to the capturing user; do not publish them into shared discussions without an explicit request to share.',
    { task_id: z.string().uuid() }, read,
    async ({ task_id }) => result(await apiRequest(`/api/tasks/${task_id}/analysis`)),
  );
  server.tool('review_task_suggestions',
    'Apply, dismiss, undo or acknowledge Smart Capture suggestions, matching the task sheet. Read get_task_suggestions first. The API rejects stale suggestions and checks ownership and destination access.',
    { task_id: z.string().uuid(), action: z.enum(['apply', 'dismiss', 'undo', 'acknowledge']) }, write,
    async ({ task_id, action }) => result(await apiRequest(`/api/tasks/${task_id}/analysis`, {
      method: 'POST', body: JSON.stringify({ action }),
    })),
  );
  server.tool('list_task_goals',
    'Read the invoking user\'s private goals linked to a task, including rejected links. Goal links are private even when a task is shared; do not disclose them to the thread without explicit permission to share.',
    { task_id: z.string().uuid() }, read,
    async ({ task_id }) => {
      const snapshot = await apiRequest<{ goals: { goal: unknown; links: { kind: string; id: string; state: string }[] }[] }>('/api/goals');
      return result(snapshot.goals.flatMap(({ goal, links }) => {
        const link = links.find(item => item.kind === 'task' && item.id === task_id);
        return link ? [{ goal, link }] : [];
      }));
    },
  );
  server.tool('set_task_goal',
    'Link or unlink a task from a personal goal when the user explicitly requests it. Use the current goal revision from get_goal or list_task_goals. An unlink is retained so automatic discovery cannot re-add it. This does not approve or start goal work.',
    { task_id: z.string().uuid(), goal_id: z.string().uuid(), revision: z.number().int().positive(), linked: z.boolean() }, write,
    async ({ task_id, goal_id, revision, linked }) => result(await apiRequest(`/api/goals/${goal_id}/links`, {
      method: 'PUT', body: JSON.stringify({ kind: 'task', id: task_id, revision, source: 'manual',
        reason: linked ? 'Linked at your request through Lucid.' : 'Unlinked at your request through Lucid.',
        state: linked ? 'active' : 'rejected' }),
    })),
  );
}
