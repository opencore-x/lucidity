import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { mergeFacts, RECALL_OUTPUT_GUIDANCE } from '@lucidity/runtime';
import { recallRequest } from './recall.js';

// Compatibility helpers; tools never write a flat file.
export function rememberFact(existing: string[], fact: string) {
  const clean = fact.trim();
  return { facts: clean ? mergeFacts(existing, [clean]) : existing,
    changed: !!clean && !existing.some(f => f.toLowerCase() === clean.toLowerCase()) };
}
export function forgetFacts(existing: string[], match: string) {
  const needle = match.trim().toLowerCase();
  const facts = needle ? existing.filter(f => !f.toLowerCase().includes(needle)) : existing;
  return { facts, removed: existing.length - facts.length };
}
const scope = { projectId: z.string().optional() };
const MemorySourceSchema = z.object({ id: z.string().min(1).max(4000), revision: z.string().min(1).max(100) });
const operation = { operationId: z.string().uuid().optional(), ...scope };
const value = { fact: z.string().trim().min(1).max(4000), certainty: z.enum(['explicit', 'inferred']).default('explicit'),
  currentSourceQuote: z.string().trim().min(1).max(4000).optional().describe('Exact supporting quote from the current user message when paraphrasing it. The daemon resolves its original ID. For earlier messages or notes, supply their sources instead. Omit for a verbatim current-message fact.'),
  sources: z.array(MemorySourceSchema).max(8).default([]),
  pinned: z.boolean().optional().describe('Prioritize this memory in every private context for its scope. Set only when asked to always retain it; false unpins it. Omission preserves the current setting.') };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const write = { ...readOnly, readOnlyHint: false, destructiveHint: true };
async function memory(command: unknown) {
  try {
    const result = await recallRequest({ action: 'memory', command });
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result };
  } catch (error) { return { isError: true, content: [{ type: 'text' as const,
    text: error instanceof Error ? error.message : 'Memory unavailable.' }] }; }
}
export function registerMemoryTools(server: McpServer) {
  server.tool('read_memory', 'Inspect private structured memories, source revisions, uncertainty and correction history. Select a stable projectId for project-scoped memories. Follow nextOffset. Unavailable sources are redacted. Limit: integer 1-100 (default 20); offset: integer 0-100000 (default 0). ' + RECALL_OUTPUT_GUIDANCE,
    { ...scope, includeForgotten: z.boolean().optional(), offset: z.number().int().min(0).max(100000).optional().describe('Pagination offset: integer 0-100000 (default 0).'), limit: z.number().int().min(1).max(100).optional().describe('Memories per page: integer 1-100 (default 20).') }, readOnly,
    async input => memory({ action: 'list', ...input }));
  server.tool('remember', 'Save a stable preference or decision only when asked to remember it. Use an existing subject key to detect conflicts. Supply original source IDs/revisions when available; inferred facts require sources. Never learn from generated summaries or briefings. Re-remember only after explicit user instruction to restore forgotten memory. Set pinned only when asked to always retain it in context.',
    { ...operation, ...value, key: z.string().trim().min(1).max(200), reRemember: z.boolean().optional() }, write,
    async ({ fact, operationId, ...input }) => memory({ action: 'remember', ...input, text: fact, operationId: operationId ?? randomUUID() }));
  server.tool('correct_memory', 'Correct a private memory after inspecting its current version. Retains prior wording as superseded history. Mutable task status belongs in the task service. Set pinned only when asked to always retain it in context; false unpins it and omission preserves the setting.',
    { ...operation, ...value, id: z.string(), expectedVersion: z.number().int().min(1) }, write,
    async ({ fact, operationId, ...input }) => memory({ action: 'correct', ...input, text: fact, operationId: operationId ?? randomUUID() }));
  server.tool('forget', 'Forget an inspected memory by ID and current version. Removes learned wording/history and suppresses automatic relearning from its sources. Original chats/notes and provider context are retained; explain this distinction and recommend a fresh chat when needed.',
    { ...operation, id: z.string(), expectedVersion: z.number().int().min(1) }, write,
    async ({ operationId, ...input }) => memory({ action: 'forget', ...input, operationId: operationId ?? randomUUID() }));
}
