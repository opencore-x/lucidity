import { createHash } from 'node:crypto';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { CONFIG_DIR, CONFIG_PATH, type DaemonConfig } from '../config.js';

const require = createRequire(import.meta.url);

/** Scoped MCP wiring for the daemon's Claude/Codex chat turns.
 * Client registration is handled separately by guided setup. */
export interface McpWiring {
  /** Path to the hermetic MCP config JSON (`--mcp-config`). */
  configPath: string;
  /** Tool patterns to auto-approve (`--allowedTools`). */
  allowedTools: string[];
}

/**
 * Build a hermetic MCP config for the chat/ask path from the capability dial
 * (GitHub #98). Spawns the existing `@lucidity/mcp-server` over stdio with the
 * daemon's API key + URL, plus the vault path when memory is enabled so the
 * server registers its memory tools. Returns `undefined` when no tool capability
 * is on (the read-only companion tier — the executor then denies all tools).
 *
 * `--strict-mcp-config` (added by the executor) means only this server loads, so
 * the user's global `~/.claude` MCP servers never leak into Lucid's chat.
 */
export function buildLucidityMcpConfig(
  config: DaemonConfig,
  directory = CONFIG_DIR,
): McpWiring | undefined {
  const { tasks, memory, automations } = config.capabilities;
  if (!tasks && !memory && !automations) return undefined;

  // Resolve the built server entry (its package `main` → dist/index.js) and run it
  // with the same node that runs the daemon — robust under launchd (no PATH lookup).
  const serverEntry = require.resolve('@lucidity/mcp-server');

  const env: Record<string, string> = {
    LUCIDITY_API_KEY: config.apiKey,
    LUCIDITY_API_URL: config.apiUrl,
    ...(automations ? { LUCIDITY_DAEMON_CONFIG_PATH: CONFIG_PATH } : {}),
    LUCIDITY_RECALL_CONFIG_PATH: memory ? CONFIG_PATH : '',
    LUCIDITY_AGENT_SOURCE_ID: '',
  };
  // Only expose memory tools (and the vault dir) when the memory capability is on.
  if (memory) env['LUCIDITY_VAULT_PATH'] = config.vaultPath;
  // Let the notes tools reach the user's vault when task tools are on.
  if (tasks && config.notesPath) env['LUCIDITY_NOTES_PATH'] = config.notesPath;

  const mcpConfig = {
    mcpServers: {
      lucidity: { command: process.execPath, args: [serverEntry], env },
    },
  };

  const configPath = join(directory, 'mcp.json');
  writeFileSync(configPath, JSON.stringify(mcpConfig, null, 2), 'utf8');
  try {
    chmodSync(configPath, 0o600); // holds the luc_ key in `env`
  } catch {
    // best-effort (non-POSIX); the file lives under ~/.lucidity which is already 0700-ish
  }

  // When tasks is on, memory tools are only registered if memory is also on (via the
  // vault-path env), so the wildcard can't over-grant. When only memory is on, the
  // task tools stay registered but unlisted here → denied.
  const allowedTools = tasks
    ? ['mcp__lucidity__*']
    : [
        ...(memory
          ? [
              'mcp__lucidity__read_memory',
              'mcp__lucidity__remember',
              'mcp__lucidity__correct_memory',
              'mcp__lucidity__forget',
              'mcp__lucidity__search_conversations',
              'mcp__lucidity__search_personal_context',
              'mcp__lucidity__read_recall_source',
            ]
          : []),
        ...(automations
          ? [
              'mcp__lucidity__get_automations',
              'mcp__lucidity__get_automation_run',
              'mcp__lucidity__manage_automation',
              'mcp__lucidity__list_webhook_automations',
              'mcp__lucidity__manage_webhook_automation',
            ]
          : []),
      ];

  return { configPath, allowedTools };
}

/** Interactive coding exposes the Lucidity server's tools independently of the companion task dial. */
export function buildCodingMcpConfig(config: DaemonConfig, directory = CONFIG_DIR, privateRecall = true): McpWiring {
  const configPath = join(directory, privateRecall ? 'coding-mcp.json' : 'invocation-coding-mcp.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      mcpServers: {
        lucidity: {
          command: process.execPath,
          args: [require.resolve('@lucidity/mcp-server')],
          env: {
            LUCIDITY_API_KEY: config.apiKey,
            LUCIDITY_API_URL: config.apiUrl,
            LUCIDITY_DAEMON_CONFIG_PATH: CONFIG_PATH,
            LUCIDITY_RECALL_CONFIG_PATH: privateRecall ? CONFIG_PATH : '',
            LUCIDITY_AGENT_SOURCE_ID: '',
            LUCIDITY_WORKTREE_TOOLS: '1',
            LUCIDITY_ARTIFACT_SOURCE_ROOTS: JSON.stringify([
              ...config.repos.map((repo) => repo.path), ...config.repoRoots,
              join(homedir(), '.lucidity', 'worktrees'),
            ]),
            ...(config.notesPath ? { LUCIDITY_NOTES_PATH: config.notesPath } : {}),
            LUCIDITY_VAULT_PATH: privateRecall && config.capabilities.memory ? config.vaultPath : '',
          },
        },
      },
    }),
    { mode: 0o600 },
  );
  chmodSync(configPath, 0o600);
  return {
    configPath,
    allowedTools: ['mcp__lucidity__*'],
  };
}

/** Explicit shared requests have the complete configured Lucidity catalog, independent of the companion dial. */
export function buildInvocationMcpConfig(config: DaemonConfig, directory: string): McpWiring {
  return buildCodingMcpConfig({ ...config, capabilities: { ...config.capabilities, memory: true } }, directory, false);
}

/** Keep concurrent repository sessions separate, including retained provider sessions. */
export function scopeCodingMcpConfig<T extends { configPath: string }>(wiring: T, repoId: string, agentSourceId?: string, titleRequestId?: string, summaryRequestId?: string): T {
  const config = JSON.parse(readFileSync(wiring.configPath, 'utf8'));
  const lucidity = config.mcpServers?.lucidity;
  if (!lucidity?.env || (!lucidity.env.LUCIDITY_RECALL_CONFIG_PATH && !titleRequestId && !lucidity.env.LUCIDITY_TITLE_REQUEST_ID && !summaryRequestId && !lucidity.env.LUCIDITY_SUMMARY_REQUEST_ID)) return wiring;
  if (lucidity.env.LUCIDITY_RECALL_CONFIG_PATH) {
    lucidity.env.LUCIDITY_RECALL_REPO_ID = repoId;
    lucidity.env.LUCIDITY_AGENT_SOURCE_ID = agentSourceId ?? '';
  }
  lucidity.env.LUCIDITY_TITLE_REQUEST_ID = titleRequestId ?? '';
  lucidity.env.LUCIDITY_SUMMARY_REQUEST_ID = summaryRequestId ?? '';
  lucidity.env.LUCIDITY_MEMORY_REQUEST_ID = summaryRequestId ?? '';
  const content = JSON.stringify(config);
  const key = createHash('sha256').update(content).digest('hex');
  const configPath = join(dirname(wiring.configPath), `coding-recall-${key}.json`);
  try { writeFileSync(configPath, content, { mode: 0o600, flag: 'wx' }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  return { ...wiring, configPath };
}
