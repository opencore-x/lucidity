import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';
import { formatCommandEvents, summarizeCommandEvents, type CommandEvent } from './commandEventFormat.js';

export function registerCommandEventTools(server: McpServer) {
  server.tool(
    'get_command_events',
    'Read what was said to Fast mode and Chat on the Lucid button, oldest first and grouped by sentence: what was heard, whether the phone, Jev or Lucid handled it and which rule read it, what it did and to which task or project, how long it took, the screen and the task open in its sheet, which earlier question it answers, what Jev answered with its confidences, and what happened next (done, asked, clarify, unclear, failed, undone, chose, handed_to_chat). Kept for 14 days. For reviewing Fast mode and proposing improvements.',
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
        ? `${summarizeCommandEvents(events)}\n\n${formatCommandEvents(events)}`
        : 'No instructions recorded in that period.';
      return { content: [{ type: 'text' as const, text }] };
    },
  );
}
