import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { saveArtifact } from '@lucidity/notes';

export function registerArtifactTools(server: McpServer) {
  server.tool('attach_file',
    'Save a generated screenshot, PDF, image or other output into the user-owned Notes vault and attach it to this chat with a preview. Use this to deliver files to the phone. Copy temporary outputs into the coding checkout first. Apple syncs the saved copy; a successful save does not mean it has reached another device yet.',
    { path: z.string().describe('Absolute file path inside a coding checkout'),
      project: z.string().max(120).optional().describe('Project folder name'),
      caption: z.string().max(1000).optional() },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async ({ path, project, caption }) => {
      try {
        const root = process.env.LUCIDITY_NOTES_PATH;
        if (!root) throw new Error('Connect the same Notes vault on your computer and phone before attaching files.');
        const sourceRoots: unknown = JSON.parse(process.env.LUCIDITY_ARTIFACT_SOURCE_ROOTS ?? '[]');
        if (!Array.isArray(sourceRoots) || !sourceRoots.every((item) => typeof item === 'string'))
          throw new Error('The coding checkout paths are not configured. Restart Lucidity on the computer.');
        const artifact = await saveArtifact(root, path, { sourceRoots, project, caption });
        const receipt = { type: 'lucidity.artifact', artifact };
        return { content: [{ type: 'text' as const, text: JSON.stringify(receipt) }], structuredContent: receipt };
      } catch (error) {
        return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : 'Could not attach this file.' }] };
      }
    });
}
