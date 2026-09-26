import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';

export function registerTaskTrashTools(server: McpServer) {
  server.tool('list_task_trash', 'List tasks you can restore from 30-day Trash. Task numbers are never reused.', {
    offset: z.number().int().nonnegative().optional().describe('Offset for the next page; pages contain up to 50 tasks.'),
  }, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, async ({ offset = 0 }) => {
    const page = await apiRequest<{ tasks: { id: string; title: string; deletedAt: string; parentTaskId: string | null }[]; hasMore: boolean }>(`/api/tasks/trash?offset=${offset}`);
    return { content: [{ type: 'text' as const, text: [
      ...page.tasks.map((task) => `${task.title} [${task.id}] — deleted ${task.deletedAt}${task.parentTaskId ? `; parent ${task.parentTaskId}` : ''}`),
      ...(page.hasMore ? [`next_offset: ${offset + page.tasks.length}`] : []),
      ...(!page.tasks.length ? ['Trash is empty.'] : []),
    ].join('\n') }] };
  });
  server.tool('restore_task', 'Restore a task and the subtasks deleted with it, preserving IDs, comments and activity. Restore a deleted parent first. Available for 30 days.', {
    id: z.string().uuid().describe('Task UUID from list_task_trash.'),
  }, { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, async ({ id }) => {
    const result = await apiRequest<{ restoredIds: string[] }>(`/api/tasks/${id}/restore`, { method: 'POST' });
    return { content: [{ type: 'text' as const, text: result.restoredIds.length
      ? `Restored ${result.restoredIds.length} task(s): ${result.restoredIds.join(', ')}` : 'Task is already active.' }] };
  });
}
