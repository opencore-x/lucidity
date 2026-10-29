import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { localDaemonRequest } from '../localDaemon.js';

export function registerWorktreeTools(server: McpServer) {
  server.tool('get_worktrees',
    'List Lucidity worktrees on this computer, their exact checkout paths and durable archive/delete receipts. Match the current checkout path before changing its lifetime. Use again to inspect an uncertain result; do not assume a timed out tool call failed.',
    {}, async () => {
      try {
        return { content: [{ type: 'text' as const, text: JSON.stringify(await localDaemonRequest('worktrees', { action: 'list' })) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text' as const, text: String((error as Error).message) }] };
      }
    });
  server.tool('manage_worktree',
    'Only when the user explicitly asks, archive or permanently delete a registered Lucidity worktree. Use get_worktrees first to identify its exact checkout. Archive preserves a restorable snapshot; delete first archives, then removes its saved files and branch. The request is durable and waits for ALL active/queued turns and setup to finish. Finish your current reply after acceptance so your own worktree can become idle. Report waiting as requested, never as completed. The app receives progress and outcome automatically. Never use shell rm or git worktree remove for this. If deletion reports unmerged work, preserve it and only use force after the owner explicitly confirms discarding that work. Use the same request_id to retry an uncertain call.',
    { action: z.enum(['archive', 'delete']), repo_id: z.string(), worker_id: z.string().uuid(),
      request_id: z.string().uuid().optional(), force: z.boolean().optional() },
    async ({ action, repo_id, worker_id, request_id, force }) => {
      try {
        const result = await localDaemonRequest('worktrees', {
          action, repoId: repo_id, workerId: worker_id, id: request_id ?? randomUUID(), force,
        });
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text' as const, text: String((error as Error).message) }] };
      }
    });
}
