#!/usr/bin/env node
import { registerArtifactTools } from './tools/artifacts.js';
import { registerDecisionTools } from './tools/decisions.js';
import { registerAgentTools } from './tools/agents.js';
import { registerLocalConnectionTool } from './tools/localConnection.js';

import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerTaskTools } from './tools/tasks.js';
import { registerTaskSheetTools } from './tools/taskSheet.js';
import { registerTaskActivityTools } from './tools/taskActivity.js';
import { registerTaskTrashTools } from './tools/taskTrash.js';
import { registerTaskOccurrenceTools } from './tools/taskOccurrences.js';
import { setClientNameReader } from './client.js';
import { IGNORED_ARGUMENTS, rejectUnknownArguments } from './strictArguments.js';
import { registerProjectTools } from './tools/projects.js';
import { registerGoalTools } from './tools/goals.js';
import { registerQueryTools } from './tools/queries.js';
import { registerMilestoneTools } from './tools/milestones.js';
import { registerCommentTools } from './tools/comments.js';
import { registerNoteTools } from './tools/notes.js';
import { registerMemoryTools } from './tools/memory.js';
import { registerRecallTools } from './tools/recall.js';
import { registerJournalTools } from './tools/journal.js';
import { registerWorktreeTools } from './tools/worktrees.js';
import { registerAutomationTools } from './tools/automations.js';
import { registerCommandEventTools } from './tools/commandEvents.js';

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

const server = new McpServer(
  { name: 'lucidity', version },
  {
    instructions:
      'Lucidity tasks, projects, Notes and Journal. ' +
      'History: follow supplied sources first; search_conversations for chats, search_journal for Journal. ' +
      'Resolve IDs via list/search then get_task; paginate list_tasks. ' +
      'complete_task sets a desired state; repeats need occurrence_id from get_task. ' +
      'Note paths are vault-relative; private memory needs the paired computer. ' +
      'AI comments: source="claude" plus agent_provider; set agent_model and agent_client only when known. Never infer model from host.',
  },
);

rejectUnknownArguments(server, IGNORED_ARGUMENTS);
setClientNameReader(() => server.server.getClientVersion()?.name);
registerTaskTools(server);
registerLocalConnectionTool(server);
registerTaskSheetTools(server);
registerTaskActivityTools(server);
registerTaskTrashTools(server);
registerTaskOccurrenceTools(server);
registerProjectTools(server);
registerGoalTools(server);
registerQueryTools(server);
registerMilestoneTools(server);
registerCommentTools(server);
registerNoteTools(server);
// Files and decision cards only make sense inside a coding chat, which can show them.
if (process.env.LUCIDITY_ARTIFACT_SOURCE_ROOTS && process.env.LUCIDITY_DAEMON_CONFIG_PATH) {
  registerArtifactTools(server);
  registerDecisionTools(server);
}
registerJournalTools(server);
registerCommandEventTools(server);
if (process.env.LUCIDITY_DAEMON_CONFIG_PATH) registerAutomationTools(server);
if (process.env.LUCIDITY_DAEMON_CONFIG_PATH && process.env.LUCIDITY_WORKTREE_TOOLS === '1') registerWorktreeTools(server);
if (process.env.LUCIDITY_DAEMON_CONFIG_PATH && process.env.LUCIDITY_AGENT_SOURCE_ID) registerAgentTools(server);
// Lucid's own long-term memory — only when the daemon runs us with a vault
// (`LUCIDITY_VAULT_PATH`). Standalone clients can opt in with the same variable.
if (process.env['LUCIDITY_VAULT_PATH']?.trim() || process.env.LUCIDITY_RECALL_CONFIG_PATH?.trim()) registerMemoryTools(server);
if (process.env.LUCIDITY_RECALL_CONFIG_PATH?.trim()) registerRecallTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
