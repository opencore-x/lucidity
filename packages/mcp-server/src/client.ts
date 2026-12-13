import { HOSTED_API_URL } from '@lucidity/shared';
import { commentProvider } from './commentProvider.js';

const API_KEY = process.env['LUCIDITY_API_KEY'];
export const API_URL = process.env['LUCIDITY_API_URL'] || HOSTED_API_URL;

let getClientName: () => string | undefined = () => undefined;
export function setClientNameReader(reader: () => string | undefined) {
  getClientName = reader;
}

if (!API_KEY) {
  console.error(
    'LUCIDITY_API_KEY environment variable is required.\n' +
      'Generate one in Lucidity app: Settings → API Key → Generate.',
  );
  process.exit(1);
}

/**
 * Statuses worth trying again.
 *
 * Every deploy of the API is a window where any tool call dies — this client dials
 * the hosted API, and every API release restarts it. A bare 500 is in
 * here too: it's what a request caught mid-restart returns, and the cost of one
 * extra attempt on a genuine server bug is a second.
 *
 * Nothing in the 4xx range. A 400 or a 409 is the caller's problem, and retrying it
 * only delays the message that would have told them so.
 */
const RETRYABLE = new Set([500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [400, 1200];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const url = `${API_URL}${endpoint}`;
  const provider = commentProvider(getClientName());

  let lastStatus = 0;
  let lastMessage = '';

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${API_KEY}`,
          'X-Lucidity-Actor': 'agent',
          ...(provider ? { 'X-Lucidity-Agent-Provider': provider } : {}),
          ...options.headers,
        },
      });
    } catch (e) {
      // A dropped connection mid-restart looks like this rather than like a 502.
      lastStatus = 0;
      lastMessage = e instanceof Error ? e.message : String(e);
      if (attempt < MAX_ATTEMPTS - 1) {
        await sleep(BACKOFF_MS[attempt] ?? 1200);
        continue;
      }
      break;
    }

    if (response.ok) {
      if (response.status === 204) return undefined as T;
      return response.json() as Promise<T>;
    }

    const body = await response.text().catch(() => '');
    let message: string;
    try {
      const json = JSON.parse(body);
      message = json.error || json.message || body;
    } catch {
      message = body || `HTTP ${response.status}`;
    }

    if (!RETRYABLE.has(response.status)) {
      throw new Error(`API error (${response.status}): ${message}`);
    }

    lastStatus = response.status;
    lastMessage = message;
    if (attempt < MAX_ATTEMPTS - 1) await sleep(BACKOFF_MS[attempt] ?? 1200);
  }

  // Say what this most likely is. "Internal Server Error" after three tries sends
  // people off editing the payload, which is exactly the wrong move — that cost
  // twenty minutes the day this was written.
  throw new Error(
    `API error (${lastStatus || 'network'}): ${lastMessage} — the Lucidity API did not ` +
      `answer after ${MAX_ATTEMPTS} attempts. It may be restarting after a deploy; ` +
      `try again in a moment.`,
  );
}
