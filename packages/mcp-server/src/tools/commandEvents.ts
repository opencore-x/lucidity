import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';

interface CommandEvent {
  mode: 'fast' | 'chat';
  heard: string;
  handledBy: 'phone' | 'jev' | 'lucid';
  did: string | null;
  reply: string | null;
  ms: number | null;
  screen: string | null;
  outcome: string;
  detail: string | null;
  createdAt: string;
}

/** One line per instruction, oldest first, in the order they were said. */
function formatEvent(e: CommandEvent): string {
  const parts = [
    new Date(e.createdAt).toISOString().replace('.000Z', 'Z'),
    `[${e.mode}]`,
    `"${e.heard}"`,
    `→ ${e.handledBy}${e.did ? `:${e.did}` : ''}`,
    e.outcome,
    e.ms != null ? `${e.ms}ms` : '',
    e.screen ? `on ${e.screen}` : '',
    e.reply ? `reply "${e.reply}"` : '',
    e.detail ? `(${e.detail})` : '',
  ];
  return parts.filter(Boolean).join(' ');
}

export function registerCommandEventTools(server: McpServer) {
  server.tool(
    'get_command_events',
    'Read what was said to Fast mode and Chat on the Lucid button, oldest first: what was heard, whether the phone, Jev or Lucid handled it, what it did, how long it took, the screen, and what happened next (done, asked, clarify, unclear, failed, undone, chose, handed_to_chat). Kept for 14 days. For reviewing Fast mode and proposing improvements.',
    {
      since: z.string().optional().describe('Only instructions from this date/time on (ISO 8601)'),
      limit: z.number().optional().describe('Max instructions to return (default 200, max 500)'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ since, limit }) => {
      const params = new URLSearchParams();
      if (since) params.set('since', since);
      if (limit !== undefined) params.set('limit', String(limit));
      const qs = params.toString();
      const { events } = await apiRequest<{ events: CommandEvent[] }>(`/api/command-events${qs ? `?${qs}` : ''}`);
      const text = events.length
        ? `${events.length} instruction(s):\n\n${events.map(formatEvent).join('\n')}`
        : 'No instructions recorded in that period.';
      return { content: [{ type: 'text' as const, text }] };
    },
  );
}
