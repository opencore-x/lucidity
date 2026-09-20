import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_PATH } from '../config.js';
import { pairedMcpEnvironment } from './pairedConfig.js';

export const CLIENT_IDS = ['claude', 'codex'] as const;
export type ClientId = (typeof CLIENT_IDS)[number];
export interface ClientStatus {
  id: ClientId;
  label: string;
  status: 'available' | 'configured' | 'missing' | 'conflict' | 'error';
  message: string;
}
export interface ClientSetupOptions {
  configPath?: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Alternate executable entry for isolated installation checks. */
  launcherPath?: string;
}
const labels = { claude: 'Claude Code', codex: 'Codex' };
const execute = promisify(execFile);
const require = createRequire(import.meta.url);
const runtimeRequire = createRequire(require.resolve('@lucidity/runtime'));

/** Always use the tested, bundled official CLI; no shell or npm shim execution. */
export function clientCommand(id: ClientId): { command: string; prefix: string[] } {
  if (id === 'codex')
    return {
      command: process.execPath,
      prefix: [runtimeRequire.resolve('@openai/codex/bin/codex.js')],
    };
  const sdk = runtimeRequire.resolve('@anthropic-ai/claude-agent-sdk');
  const musl =
    process.platform === 'linux' &&
    !(
      process.report.getReport() as { header: { glibcVersionRuntime?: string } }
    ).header.glibcVersionRuntime
      ? '-musl'
      : '';
  const native = createRequire(sdk).resolve(
    `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${musl}/package.json`,
  );
  return {
    command: join(
      dirname(native),
      process.platform === 'win32' ? 'claude.exe' : 'claude',
    ),
    prefix: [],
  };
}

export function createClientSetup(options: ClientSetupOptions = {}) {
  const home = options.home ?? homedir();
  const env = options.env ?? process.env;
  const configPath = resolve(options.configPath ?? CONFIG_PATH);
  const claudeConfig = env.CLAUDE_CONFIG_DIR
    ? join(resolve(env.CLAUDE_CONFIG_DIR), '.claude.json')
    : join(home, '.claude.json');
  const codexHome = resolve(env.CODEX_HOME ?? join(home, '.codex'));
  const launcher =
    options.launcherPath ??
    fileURLToPath(new URL('../../dist/mcp/paired.js', import.meta.url));
  const args = [launcher, '--config', configPath];
  const detected = (id: ClientId) =>
    existsSync(id === 'claude' ? claudeConfig : codexHome) ||
    (env.PATH ?? env.Path ?? '')
      .split(delimiter)
      .filter(Boolean)
      .some((dir) =>
        (process.platform === 'win32'
          ? ['.exe', '.cmd', '.bat', '']
          : ['']
        ).some((ext) => existsSync(join(dir, id + ext))),
      );
  const run = async (id: ClientId, argv: string[]) => {
    const { command, prefix } = clientCommand(id);
    const childEnv = { ...env, DISABLE_AUTOUPDATER: '1' };
    const { stdout } = await execute(command, [...prefix, ...argv], {
      cwd: home,
      env: childEnv,
      timeout: 15000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  };
  const result = (
    id: ClientId,
    status: ClientStatus['status'],
    message: string,
  ): ClientStatus => ({ id, label: labels[id], status, message });
  const matches = (entry: Record<string, unknown>) =>
    entry.command === process.execPath &&
    JSON.stringify(entry.args) === JSON.stringify(args) &&
    (!entry.env || Object.keys(entry.env).length === 0) &&
    (!entry.env_vars ||
      (Array.isArray(entry.env_vars) && entry.env_vars.length === 0)) &&
    (!entry.type || entry.type === 'stdio');

  async function inspectOne(id: ClientId): Promise<ClientStatus> {
    if (!detected(id))
      return result(
        id,
        'missing',
        `Open ${labels[id]} once after installing it, then check again.`,
      );
    try {
      let entry: Record<string, unknown> | undefined;
      let present = false;
      let enabled = true;
      if (id === 'claude') {
        const config = existsSync(claudeConfig)
          ? JSON.parse(readFileSync(claudeConfig, 'utf8'))
          : {};
        if (
          !config ||
          typeof config !== 'object' ||
          Array.isArray(config) ||
          (config.mcpServers !== undefined &&
            (!config.mcpServers ||
              typeof config.mcpServers !== 'object' ||
              Array.isArray(config.mcpServers)))
        )
          throw new Error('Invalid config');
        present = Object.hasOwn(config.mcpServers ?? {}, 'lucidity');
        if (present) entry = config.mcpServers.lucidity;
      } else {
        const list: unknown = JSON.parse(
          await run(id, ['mcp', 'list', '--json']),
        );
        if (!Array.isArray(list)) throw new Error('Invalid list');
        const existing = list.find((e) => e?.name === 'lucidity');
        if (existing) {
          present = true;
          entry = existing.transport;
          enabled = existing.enabled !== false;
        }
      }
      if (!present)
        return result(
          id,
          'available',
          'Add your Lucidity tasks, projects and comments.',
        );
      if (entry && typeof entry === 'object' && matches(entry) && enabled)
        return result(
          id,
          'configured',
          'Settings saved. Open a new session to use Lucidity.',
        );
      return result(
        id,
        'conflict',
        'A different or disabled Lucidity connection already exists. Your settings have been kept.',
      );
    } catch {
      // Native CLI errors can quote config values. Never return their stdout/stderr.
      return result(
        id,
        'error',
        `Could not read ${labels[id]} settings. Check its MCP settings, then try again.`,
      );
    }
  }

  async function inspect(): Promise<ClientStatus[]> {
    return Promise.all(CLIENT_IDS.map(inspectOne));
  }
  async function configure(ids: ClientId[]): Promise<ClientStatus[]> {
    pairedMcpEnvironment(configPath);
    if (!existsSync(launcher))
      throw new Error(
        'Build or reinstall Lucidity before connecting your AI apps.',
      );
    const lock = join(dirname(configPath), 'mcp-setup.lock');
    mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
    if (existsSync(lock)) {
      const pid = Number(readFileSync(lock, 'utf8'));
      if (Number.isInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 0);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ESRCH')
            unlinkSync(lock);
        }
      }
    }
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
    } catch {
      throw new Error(
        'MCP setup is already running. Wait for it to finish, then try again.',
      );
    }
    try {
      const results: ClientStatus[] = [];
      for (const id of [...new Set(ids)]) {
        const before = await inspectOne(id);
        if (before.status !== 'available') {
          results.push(before);
          continue;
        }
        try {
          await run(id, [
            'mcp',
            'add',
            ...(id === 'claude' ? ['--scope', 'user'] : []),
            'lucidity',
            '--',
            process.execPath,
            ...args,
          ]);
          const after = await inspectOne(id);
          results.push(
            after.status === 'configured'
              ? after
              : result(
                  id,
                  'error',
                  `Could not confirm ${labels[id]} settings. Check again before retrying.`,
                ),
          );
        } catch {
          results.push(
            result(
              id,
              'error',
              `Could not save ${labels[id]} settings. Check its MCP settings, then run lucidity setup-mcp ${id}.`,
            ),
          );
        }
      }
      return results;
    } finally {
      unlinkSync(lock);
    }
  }
  return { inspect, configure };
}

export async function runClientSetup(argv: string[]) {
  if (argv.some((id) => !CLIENT_IDS.includes(id as ClientId)))
    throw new Error('Usage: lucidity setup-mcp [claude] [codex]');
  const setup = createClientSetup();
  const selected = argv.length
    ? (argv as ClientId[])
    : (await setup.inspect())
        .filter((c) => c.status !== 'missing')
        .map((c) => c.id);
  if (!selected.length)
    throw new Error(
      'Install and open Claude Code or Codex first, then run lucidity setup-mcp again.',
    );
  const results = await setup.configure(selected);
  for (const row of results) console.error(`${row.label}: ${row.message}`);
  if (results.some((row) => row.status !== 'configured')) process.exitCode = 1;
}
