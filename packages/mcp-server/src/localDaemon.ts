import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export async function localDaemonRequest(
  endpoint: 'automations' | 'worktrees',
  body: unknown,
  configPath = process.env.LUCIDITY_DAEMON_CONFIG_PATH,
  request = fetch,
) {
  if (!configPath)
    throw new Error(
      'Connect this client using lucidity setup-mcp on the computer that runs your jobs.',
    );
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  if (
    process.env.LUCIDITY_API_KEY &&
    config.apiKey !== process.env.LUCIDITY_API_KEY
  )
    throw new Error(
      'The local computer and this MCP connection belong to different accounts.',
    );
  const port = config.chatPort ?? 4849;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Invalid local Lucidity port');
  const token = readFileSync(
    join(dirname(configPath), 'chat-token'),
    'utf8',
  ).trim();
  const response = await request(`http://127.0.0.1:${port}/${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
    redirect: 'error',
  }).catch(() => {
    throw new Error(
      'The Lucidity daemon is unavailable on this computer. Start it to manage work on this computer.',
    );
  });
  const result = (await response.json()) as { error?: string };
  if (!response.ok)
    throw new Error(result.error ?? 'Local daemon request failed');
  return result;
}

