import { registerPlanTools } from './worktreePlan.js';
import { registerSummaryTools } from './summary.js';
import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { localDaemonRequest, localDaemonToolError } from '../localDaemon.js';
import { NO_ACTIVE_TURN, turnRequestId, turnToolsEnabled } from '../turnIds.js';

export function registerWorktreeTools(server: McpServer) {
  registerSummaryTools(server);
  registerPlanTools(server);
  if (turnToolsEnabled('title')) server.tool('suggest_worktree_title',
    'Quietly save a short worktree title suggestion using the context of this coding turn. Use only when the task is clear. This is internal metadata: do not announce it or include it in your chat reply. It never renames files or branches; the app decides when to display it. No extra model request is needed.',
    { title: z.string().trim().min(1).max(60).regex(/^[^\r\n\t]+$/) },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ title }) => {
      try {
        const requestId = turnRequestId('title');
        if (!requestId) return localDaemonToolError(new Error(NO_ACTIVE_TURN));
        const result = await localDaemonRequest('worktrees', { action: 'suggest-title', requestId, title });
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (error) {
        return localDaemonToolError(error);
      }
    });
  server.tool('get_worktrees',
    'List Lucidity worktrees on this computer with their exact checkout paths, newest first, and recent creation/archive/delete receipts. Returns nextWorkerId for create_worktree. ' +
    'Lists unarchived worktrees a page at a time: pass nextOffset back as offset, or archived=true for archived ones. ' +
    'To find one, pass path (an exact checkout path, such as your working directory) or worker_id; this also returns its receipts, including after it is archived or deleted. ' +
    'Match the current checkout path before changing its lifetime. Use again to inspect an uncertain result; do not assume a timed out tool call failed.',
    { path: z.string().max(4096).optional(), worker_id: z.string().uuid().optional(), repo_id: z.string().max(300).optional(),
      archived: z.boolean().optional(), offset: z.number().int().min(0).optional() },
    { readOnlyHint: true, openWorldHint: false },
    async ({ path, worker_id, repo_id, archived, offset }) => {
      try {
        const result = await localDaemonRequest('worktrees', { action: 'list', path, workerId: worker_id, repoId: repo_id, archived, offset });
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (error) {
        return localDaemonToolError(error);
      }
    });
  server.tool('create_worktree',
    (process.env.LUCIDITY_ORCHESTRATION_MODE === 'orchestrator'
      ? 'You may automatically create a worker for authorized independent work or long-running jobs in the same repository when no suitable idle worker is available. Respect owner overrides and normal safeguards. Other creation requires an explicit request. '
      : 'When the user asks to create or delegate work in a new Lucidity worktree, create one in a configured repository using its normal base and setup. ') +
    'Use nextWorkerId from get_worktrees as worker_id. Reuse that ID and identical input after a timeout, never create a replacement blindly. ' +
    'Omit title for the next automatic Worktree number. Creation and setup may still be running; inspect get_worktrees with this worker_id, and list_agents. ' +
    (process.env.LUCIDITY_ORCHESTRATION_MODE === 'direct' ? '' : 'Once listed, send_agent_message can start its first conversation. ') +
    'This tool does not send a prompt, change repository settings or start an agent.',
    { repo_id: z.string().min(1).max(300), worker_id: z.string().uuid().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i),
      title: z.string().trim().min(1).max(120).optional() },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ repo_id, worker_id, title }) => {
      try {
        const result = await localDaemonRequest('worktrees', { action: 'create', repoId: repo_id, workerId: worker_id, title });
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (error) {
        return localDaemonToolError(error);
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
        return localDaemonToolError(error);
      }
    });
}
