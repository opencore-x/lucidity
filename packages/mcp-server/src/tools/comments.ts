import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';
import { commentProvider } from '../commentProvider.js';

interface Comment {
  id: string;
  taskId: string;
  userId: string;
  content: string;
  source: string;
  agentProvider?: 'claude' | 'codex' | null;
  agentModel?: string | null;
  agentClient?: string | null;
  createdAt: string;
  updatedAt: string;
}

function formatComment(c: Comment): string {
  const sourceLabel = c.source === 'claude'
    ? ` (${c.agentModel || (c.agentProvider === 'codex' ? 'Codex' : c.agentProvider === 'claude' ? 'Claude' : 'AI')}${c.agentClient ? ` via ${c.agentClient}` : ''})`
    : '';
  const date = new Date(c.createdAt).toLocaleDateString();
  return `[${date}${sourceLabel}] ${c.content}`;
}

export function registerCommentTools(server: McpServer) {
  server.tool(
    'list_comments',
    'List comments on a task.',
    {
      task_id: z.string().describe('Task ID to list comments for'),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ task_id }) => {
      const comments = await apiRequest<Comment[]>(
        `/api/tasks/${task_id}/comments`,
      );

      const summary =
        comments.length === 0
          ? 'No comments on this task.'
          : comments.map((c) => `- ${formatComment(c)} [${c.id}]`).join('\n');

      return {
        content: [
          {
            type: 'text' as const,
            text: `${comments.length} comment(s):\n\n${summary}`,
          },
          { type: 'text' as const, text: JSON.stringify({ comments }) },
        ],
      };
    },
  );

  server.tool(
    'create_comment',
    'Add a comment to a task.',
    {
      task_id: z.string().describe('Task ID to comment on'),
      content: z.string().describe('Comment content (supports markdown)'),
      reply_to_id: z.string().uuid().optional().describe('Reply to an existing comment in this task; preserves the exact reply link.'),
      source: z
        .enum(['user', 'claude'])
        .optional()
        .describe("Comment source: 'user' (default) for human-authored text; 'claude' is the legacy API value for AI-generated comments from any client, including Codex"),
      agent_provider: z
        .enum(['claude', 'codex'])
        .optional()
        .describe('Provider that wrote the AI comment. Set this when known; otherwise a recognized MCP client name is used. Omit for human comments.'),
      agent_model: z.string().trim().min(1).max(100).optional()
        .describe('Model that wrote this comment, only when known from the active session. Never infer it from the host app or provider.'),
      agent_client: z.string().trim().min(1).max(100).optional()
        .describe('Application hosting the agent, for example Conductor. Omit when unknown; it is separate from the provider and model.'),
    },
    {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ task_id, content, reply_to_id, source, agent_provider, agent_model, agent_client }) => {
      const body: Record<string, unknown> = { content };
      if (reply_to_id !== undefined) body['replyToId'] = reply_to_id;
      const resolvedSource = source ?? (agent_provider || agent_model || agent_client ? 'claude' : undefined);
      if (resolvedSource) body['source'] = resolvedSource;
      if (resolvedSource === 'claude') {
        const provider = agent_provider ?? commentProvider(server.server.getClientVersion()?.name);
        if (provider) body['agentProvider'] = provider;
        if (agent_model) body['agentModel'] = agent_model;
        if (agent_client) body['agentClient'] = agent_client;
      }

      const comment = await apiRequest<Comment>(
        `/api/tasks/${task_id}/comments`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );

      return {
        content: [
          {
            type: 'text' as const,
            text: `Added comment: ${formatComment(comment)} [${comment.id}]`,
          },
        ],
      };
    },
  );

  server.tool(
    'delete_comment',
    'Delete a comment from a task. Get the comment_id from list_comments or get_task.',
    {
      task_id: z.string().describe('Task ID the comment belongs to'),
      comment_id: z.string().describe('Comment ID to delete'),
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ task_id, comment_id }) => {
      await apiRequest(`/api/tasks/${task_id}/comments/${comment_id}`, {
        method: 'DELETE',
      });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Deleted comment ${comment_id} from task ${task_id}.`,
          },
        ],
      };
    },
  );
}
