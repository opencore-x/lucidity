import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';

interface ActivityPage {
  events: {
    id: string;
    actorName: string | null;
    actorHandle: string | null;
    actorKind: string;
    agentProvider: string | null;
    agentModel: string | null;
    agentClient: string | null;
    type: string;
    occurrenceDate?: string | null;
    occurrenceId?: string | null;
    changes: { field: string; from: unknown; to: unknown }[];
    createdAt: string;
  }[];
  nextCursor: string | null;
}

const short = (value: unknown) => value == null ? 'none' : String(value).slice(0, 120);

export function registerTaskActivityTools(server: McpServer) {
  server.tool('list_task_activity',
    'Read automatic task change history, newest first, including the member and any recorded agent attribution. Follow next_cursor for older changes. Comments are separate.',
    {
      task_id: z.string().uuid(),
      cursor: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ task_id, cursor, limit }) => {
      const params = new URLSearchParams();
      if (cursor) params.set('cursor', cursor);
      if (limit) params.set('limit', String(limit));
      const page = await apiRequest<ActivityPage>(`/api/tasks/${task_id}/activity?${params}`);
      const lines = page.events.map((event) => {
        const person = event.actorHandle ? `@${event.actorHandle}` : event.actorName ?? event.actorKind;
        const agent = event.actorKind === 'agent'
          ? ` via ${event.agentModel || event.agentProvider || 'AI'}${event.agentClient ? ` (${event.agentClient})` : ''}`
          : '';
        const changes = event.changes.map((change) => change.field === 'description'
          ? 'edited description'
          : `${change.field}: ${short(change.from)} → ${short(change.to)}`).join('; ');
        const occurrence = event.occurrenceId ? `Occurrence ${event.occurrenceDate ?? ''} [${event.occurrenceId}]: ` : '';
        return `[${event.createdAt} · ${person}${agent}] ${occurrence}${changes || event.type} [${event.id}]`;
      });
      return { content: [{ type: 'text' as const, text: [
        ...(lines.length ? lines : ['No activity recorded. Older task changes were not backfilled.']),
        ...(page.nextCursor ? [`next_cursor: ${page.nextCursor}`] : []),
      ].join('\n') }] };
    });
}
