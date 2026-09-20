import { installAutomationSkill } from './skill.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_DIR, type DaemonConfig } from '../config.js';

/** Natural-language clients use MCP; this JSON interface also supports scripts and debugging. */
export async function runAutomationsCli(config: DaemonConfig, args: string[]) {
  if (args.includes('--help')) {
    process.stdout.write(
      'lucidity automations [list | get <run-id> | command <json-file> | install-skill [claude|codex|both]]\nCommands use the AutomationCommand contract; credentials stay on this computer.\n',
    );
    return;
  }
  const [action = 'list', value] = args;
  if (action === 'install-skill') {
    process.stdout.write(installAutomationSkill(value).join('\n') + '\n');
    return;
  }
  const body =
    action === 'list'
      ? { kind: 'getAutomations' }
      : action === 'get' && value
        ? { kind: 'getAutomations', runId: value }
        : action === 'command' && value
          ? {
              kind: 'automation',
              command: JSON.parse(readFileSync(value, 'utf8')),
            }
          : undefined;
  if (!body) throw new Error('Use lucidity automations --help');
  const token = readFileSync(join(CONFIG_DIR, 'chat-token'), 'utf8').trim();
  const response = await fetch(
    `http://127.0.0.1:${config.chatPort}/automations`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    },
  ).catch(() => {
    throw new Error('Start Lucidity on this computer to manage automations.');
  });
  const result = (await response.json()) as { error?: string };
  if (!response.ok)
    throw new Error(
      result.error ?? `Automation request failed (${response.status})`,
    );
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}
