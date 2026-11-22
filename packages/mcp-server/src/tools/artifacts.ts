import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ChatAttachmentSchema, type ChatAttachment } from '@lucidity/shared';
import { localDaemonRequest } from '../localDaemon.js';

/** Hand a file to the computer's attachment store; the daemon validates the path against its coding folders. */
export async function importAttachment(
  input: { path: string; caption?: string },
  request: (endpoint: 'attachments/import', body: unknown) => Promise<unknown> = (endpoint, body) => localDaemonRequest(endpoint, body),
): Promise<{ type: 'lucidity.attachment'; attachment: ChatAttachment }> {
  const result = await request('attachments/import', { path: input.path, ...(input.caption ? { caption: input.caption } : {}) });
  const attachment = ChatAttachmentSchema.parse((result as { attachment?: unknown })?.attachment);
  return { type: 'lucidity.attachment', attachment };
}

export function registerArtifactTools(server: McpServer, request?: Parameters<typeof importAttachment>[1]) {
  server.tool('attach_file',
    'Attach a generated screenshot, PDF, image or other output to this chat. The file stays on this computer and every connected device can open it. Copy temporary outputs into the coding checkout first.',
    { path: z.string().describe('Absolute file path inside a coding checkout'),
      project: z.string().max(120).optional().describe('Ignored; kept for older callers'),
      caption: z.string().max(1000).optional() },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async ({ path, caption }) => {
      try {
        const receipt = await importAttachment({ path, caption }, request);
        return { content: [{ type: 'text' as const, text: JSON.stringify(receipt) }], structuredContent: receipt };
      } catch (error) {
        return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : 'Could not attach this file.' }] };
      }
    });
}
