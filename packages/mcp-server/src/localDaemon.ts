import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { LocalDaemonRequestError, localTransportError } from './localDaemonErrors.js';
export { localDaemonToolError } from './localDaemonErrors.js';

/** The paired computer's id, published beside the config only while the daemon listens. */
function localComputerId(configPath: string): string {
  try {
    const endpoint = JSON.parse(readFileSync(join(dirname(configPath), 'editor-endpoint.json'), 'utf8'));
    if (endpoint?.version === 1 && typeof endpoint.computerId === 'string') return endpoint.computerId;
  } catch { /* fall through */ }
  throw new Error('The local Lucidity endpoint identity could not be read. Reconnect this client before attaching files; this does not establish whether the daemon is running.');
}

export async function localDaemonRequest(
  endpoint: 'automations' | 'worktrees' | 'agents' | 'attachments/import',
  body: unknown,
  configPath = process.env.LUCIDITY_DAEMON_CONFIG_PATH,
  request = fetch,
) {
  if (!configPath)
    throw new Error(
      'Connect this client using lucidity setup-mcp on the computer that runs your jobs.',
    );
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const accountBound = endpoint === 'agents' || endpoint === 'attachments/import';
  const checkAccount = () => {
    const live = JSON.parse(readFileSync(configPath, 'utf8'));
    if (live.apiKey !== process.env.LUCIDITY_API_KEY || live.apiUrl !== process.env.LUCIDITY_API_URL)
      throw new Error('This MCP connection belongs to another account. Reconnect this client.');
  };
  if (accountBound) checkAccount();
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
      ...(endpoint === 'agents' || endpoint === 'attachments/import' ? { 'X-Lucidity-Account': createHash('sha256').update(`${config.apiUrl}\n${config.apiKey}`).digest('hex') } : {}),
      ...(endpoint === 'attachments/import' ? { 'X-Lucidity-Computer': localComputerId(configPath) } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(endpoint === 'attachments/import' ? 90_000
      : endpoint === 'agents' && (body as { action?: string })?.action === 'await' ? 55_000 : 15_000),
    redirect: 'error',
  }).catch(error => {
    throw localTransportError(error, endpoint, body);
  });
  let result: { error?: string };
  try {
    const value: unknown = await response.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError('Expected a JSON object');
    result = value as { error?: string };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw localTransportError(error, endpoint, body);
    throw new LocalDaemonRequestError('LOCAL_INVALID_RESPONSE', 'The local Lucidity tool endpoint returned an invalid response.', endpoint, body);
  }
  if (accountBound) checkAccount();
  if (response.status >= 500)
    throw new LocalDaemonRequestError('LOCAL_SERVER_ERROR', `The local Lucidity tool endpoint returned HTTP ${response.status}.`, endpoint, body);
  if (!response.ok)
    throw new Error(result.error ?? 'Local daemon request failed');
  return result;
}
