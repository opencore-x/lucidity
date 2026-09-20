import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clientCommand } from '../mcp/clients.js';
import { CONFIG_DIR } from '../config.js';

/** Explicit interactive setup; never launched by a scheduled job or the phone. */
export async function setupDesign(args: string[]) {
  if (args.includes('--help')) {
    process.stdout.write(
      'lucidity setup-design\nConnect Figma through the bundled Codex OAuth client and save the daemon’s design connection.\nFor Claude or an authenticated Pinterest server, see docs/deck-designer.md.\n',
    );
    return;
  }
  const path = join(CONFIG_DIR, 'design-mcp.json');
  const config = existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8'))
    : { mcpServers: {} };
  const server = config.mcpServers?.figma;
  if (
    server &&
    (server.type !== 'http' || server.url !== 'https://mcp.figma.com/mcp')
  )
    throw new Error(
      'A custom Figma connection already exists. Keep it or edit design-mcp.json explicitly before using this setup.',
    );
  const cli = clientCommand('codex');
  const run = (argv: string[], capture = false): Promise<string> =>
    new Promise((resolve, reject) => {
      const child = spawn(cli.command, [...cli.prefix, ...argv], {
        stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      });
      let output = '';
      child.stdout?.on('data', (data) => {
        output += data;
      });
      child.on('error', () =>
        reject(new Error('Could not start the bundled Codex client')),
      );
      child.on('exit', (code) =>
        code === 0
          ? resolve(output)
          : reject(
              new Error(
                'Figma setup did not complete. Existing credentials and jobs were preserved.',
              ),
            ),
      );
    });
  const servers = JSON.parse(await run(['mcp', 'list', '--json'], true)) as {
    name: string;
    transport?: { url?: string };
  }[];
  const existing = servers.find((entry) => entry.name === 'figma');
  if (existing && existing.transport?.url !== 'https://mcp.figma.com/mcp')
    throw new Error(
      'Codex already has a different server named figma. Resolve that name explicitly before connecting.',
    );
  if (!existing)
    await run(['mcp', 'add', 'figma', '--url', 'https://mcp.figma.com/mcp']);
  await run(['mcp', 'login', 'figma']);
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  config.mcpServers = {
    ...config.mcpServers,
    figma: server ?? { type: 'http', url: 'https://mcp.figma.com/mcp' },
  };
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  process.stdout.write(
    'Figma is configured for Codex design runs. In Lucidity, open Automations, save your board and Figma links, and run Study my taste.\n',
  );
}
