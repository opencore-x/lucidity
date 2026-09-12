import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseFacts, mergeFacts, renderMemoryFile } from '@lucidity/runtime';

function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p;
}

/** Resolved vault dir from env, or null when memory isn't wired for this session. */
function getVaultPath(): string | null {
  const p = process.env['LUCIDITY_VAULT_PATH'];
  return p && p.trim() ? expandHome(p.trim()) : null;
}

/** All memory access is jailed to this one file inside the vault — no user paths. */
function memoryFile(root: string): string {
  return join(root, 'MEMORY.md');
}

function readFacts(root: string): string[] {
  const file = memoryFile(root);
  if (!existsSync(file)) return [];
  return parseFacts(readFileSync(file, 'utf8'));
}

/** Full-file rewrite, matching the daemon's vault.writeMemoryFacts + post-briefing
 *  reflection so both writers produce an identical MEMORY.md. */
function writeFacts(root: string, facts: string[]): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(memoryFile(root), renderMemoryFile(facts), 'utf8');
}

/** Add a durable fact (dedup + cap via mergeFacts). `changed` is false when the
 *  fact was already present (case-insensitive). Pure — exported for testing. */
export function rememberFact(existing: string[], fact: string): { facts: string[]; changed: boolean } {
  const clean = fact.trim();
  if (!clean) return { facts: existing, changed: false };
  const already = existing.some((f) => f.toLowerCase() === clean.toLowerCase());
  return { facts: mergeFacts(existing, [clean]), changed: !already };
}

/** Drop every fact containing `match` (case-insensitive substring). Pure. */
export function forgetFacts(existing: string[], match: string): { facts: string[]; removed: number } {
  const needle = match.trim().toLowerCase();
  if (!needle) return { facts: existing, removed: 0 };
  const kept = existing.filter((f) => !f.toLowerCase().includes(needle));
  return { facts: kept, removed: existing.length - kept.length };
}

function text(body: string, isError = false) {
  return { content: [{ type: 'text' as const, text: body }], isError };
}

/** Runs `fn` with the resolved vault root, turning a missing config or filesystem
 *  error into an MCP tool error rather than crashing the server. */
function withMemory(fn: (root: string) => string) {
  const root = getVaultPath();
  if (!root) {
    return text('Memory is not available in this session (no vault is configured).', true);
  }
  try {
    return text(fn(root));
  } catch (err) {
    return text(`Error: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}

/**
 * Lucid's durable long-term memory (the vault `MEMORY.md`). Registered only when
 * `LUCIDITY_VAULT_PATH` is set (i.e. the daemon runs this server with the `memory`
 * capability on). Standalone clients can opt in with the same variable.
 * Facts are the same bullet-list the daily reflection maintains, so what
 * chat remembers and forgets flows straight into future briefings.
 */
export function registerMemoryTools(server: McpServer) {
  server.tool(
    'read_memory',
    "Read Lucid's durable long-term memory — the facts it remembers about the user across sessions. Returns the current bullet list.",
    {},
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async () =>
      withMemory((root) => {
        const facts = readFacts(root);
        if (!facts.length) return 'Memory is empty.';
        return facts.map((f) => `- ${f}`).join('\n');
      }),
  );

  server.tool(
    'remember',
    'Save a durable fact to long-term memory so it persists across future sessions and briefings. Use for stable facts about the user or their work, not transient chatter. Deduplicated automatically.',
    {
      fact: z.string().describe('A single durable fact to remember (one sentence).'),
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ fact }) =>
      withMemory((root) => {
        const clean = fact.trim();
        if (!clean) return 'Nothing to remember (empty fact).';
        const { facts, changed } = rememberFact(readFacts(root), clean);
        writeFacts(root, facts);
        return changed ? `Remembered: "${clean}"` : `Already remembered (no change): "${clean}"`;
      }),
  );

  server.tool(
    'forget',
    'Remove durable facts from long-term memory. Every remembered fact containing the match text (case-insensitive) is dropped. Use to correct or clear stale/wrong facts so they stop resurfacing in briefings.',
    {
      match: z.string().describe('Text to match; each remembered fact containing it (case-insensitive) is removed.'),
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ match }) =>
      withMemory((root) => {
        if (!match.trim()) return 'Nothing to forget (empty match).';
        const { facts, removed } = forgetFacts(readFacts(root), match);
        if (!removed) return `No remembered facts matched "${match}".`;
        writeFacts(root, facts);
        return `Forgot ${removed} fact${removed === 1 ? '' : 's'} matching "${match}".`;
      }),
  );
}
