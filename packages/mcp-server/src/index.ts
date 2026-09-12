#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerTaskTools } from './tools/tasks.js';
import { registerProjectTools } from './tools/projects.js';
import { registerQueryTools } from './tools/queries.js';
import { registerMilestoneTools } from './tools/milestones.js';
import { registerCommentTools } from './tools/comments.js';
import { registerNoteTools } from './tools/notes.js';
import { registerMemoryTools } from './tools/memory.js';

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

const server = new McpServer(
  { name: 'lucidity', version },
  {
    instructions:
      'Manage Lucidity tasks, projects, milestones, comments, and local notes. ' +
      'Use list/search tools to resolve IDs, then get_task for full details. ' +
      'Filter and paginate list_tasks; use get_task_stats for counts. ' +
      'complete_task toggles completion and advances recurring tasks; check state before repeating it. ' +
      "Note paths are relative to the configured vault. Memory tools, when available, share Lucid's MEMORY.md. " +
      'For AI-authored comments, source="claude" is the legacy API value for every AI client.',
  },
);

registerTaskTools(server);
registerProjectTools(server);
registerQueryTools(server);
registerMilestoneTools(server);
registerCommentTools(server);
registerNoteTools(server);
// Lucid's own long-term memory — only when the daemon runs us with a vault
// (`LUCIDITY_VAULT_PATH`). Standalone clients can opt in with the same variable.
if (process.env['LUCIDITY_VAULT_PATH']?.trim()) registerMemoryTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
