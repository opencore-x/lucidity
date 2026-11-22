import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/** Deliberately probes only the existing lightweight, unauthenticated health route.
 * Never returns configuration, credentials, paths, account identity or work data. */
export async function localConnectionStatus(env: NodeJS.ProcessEnv = process.env, request = fetch) {
  const scope = 'Local HTTP health only. Does not verify tool authentication, relay/provider readiness, or the outcome of an earlier operation.';
  const status = { observedAt: new Date().toISOString(), scope, authenticated: false as const };
  if (!env.LUCIDITY_DAEMON_CONFIG_PATH) return { ...status, configuration: 'missing', endpoint: 'not_checked',
    guidance: 'Connect this client using lucidity setup-mcp on the paired computer.' };
  let config: { chatPort?: unknown; apiKey?: unknown; apiUrl?: unknown };
  try {
    const value = JSON.parse(await readFile(env.LUCIDITY_DAEMON_CONFIG_PATH, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid configuration');
    config = value;
  } catch { return { ...status, configuration: 'unreadable', endpoint: 'not_checked', guidance: 'The local connection configuration could not be read. Reconnect this client; daemon state is unknown.' }; }
  const port = config.chatPort ?? 4849;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)
    return { ...status, configuration: 'invalid_port', endpoint: 'not_checked', guidance: 'Reconnect this client to repair its local endpoint configuration.' };
  const account = env.LUCIDITY_API_KEY && env.LUCIDITY_API_URL
    ? config.apiKey === env.LUCIDITY_API_KEY && config.apiUrl === env.LUCIDITY_API_URL ? 'matches_configuration' : 'mismatch'
    : 'not_checked';
  let token = 'missing';
  try { if ((await readFile(join(dirname(env.LUCIDITY_DAEMON_CONFIG_PATH), 'chat-token'), 'utf8')).trim()) token = 'present'; } catch { /* Report presence, not the OS error or token. */ }
  const configured = { ...status, configuration: 'readable', account, token };
  try {
    const response = await request(`http://127.0.0.1:${port}/health`, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(3000) });
    if (!response.ok) return { ...configured, endpoint: 'http_error', httpStatus: response.status,
      guidance: 'The configured endpoint responded with an error. This is not proof that the daemon stopped.' };
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || (body as { ok?: unknown }).ok !== true)
      return { ...configured, endpoint: 'invalid_response', guidance: 'The endpoint did not return the expected Lucidity health response.' };
    return { ...configured, endpoint: 'healthy', guidance: account === 'mismatch' || token === 'missing'
      ? 'The health endpoint responds, but this client needs reconnection before authenticated tools can be checked.'
      : 'The health endpoint responds. Reconcile uncertain writes using their saved receipt; health does not confirm that a write succeeded.' };
  } catch (error) {
    const failure = error as { name?: string; code?: string; cause?: { code?: string } } | null;
    const code = failure?.cause?.code ?? failure?.code;
    const endpoint = failure?.name === 'TimeoutError' || failure?.name === 'AbortError' || ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code ?? '')
      ? 'timeout' : code === 'ECONNREFUSED' ? 'connection_refused' : code === 'EPERM' || code === 'EACCES' ? 'access_denied' : error instanceof SyntaxError ? 'invalid_response' : 'transport_error';
    return { ...configured, endpoint, guidance: 'The configured local endpoint could not be verified. A timeout or stale connection does not establish that the daemon stopped.' };
  }
}

export function registerLocalConnectionTool(server: McpServer) {
  server.tool('get_local_connection_status',
    'Diagnose this MCP client’s local Lucidity connection without changing it. Reports configuration/token presence, account configuration match and a bounded loopback health probe. Never exposes credentials or private work. Health does not prove authenticated tool access, relay/provider readiness or whether an earlier mutation completed; use its saved receipt to reconcile. Does not restart services.',
    {}, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async () => { const status = await localConnectionStatus(); return { content: [{ type: 'text' as const, text: JSON.stringify(status) }], structuredContent: status }; });
}
