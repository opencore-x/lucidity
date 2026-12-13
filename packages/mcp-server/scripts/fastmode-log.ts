/**
 * What was said to Fast AI lately, read back through the same API and formatter the review
 * automation uses: `pnpm fastmode:log --since 6h` (or 30m, 2d, an ISO time), `--limit 500`.
 *
 * Uses LUCIDITY_API_KEY and LUCIDITY_API_URL, or else the daemon's ~/.lucidity/config.json, so it
 * works on the Mac with nothing to set up. Only the key's own instructions, as the API gives them.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { formatCommandEvents, summarizeCommandEvents, type CommandEvent } from '../src/tools/commandEventFormat.js';

function option(name: string): string | undefined {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
}

/** "6h", "30m", "2d" back from now, or a date as written. */
function sinceOf(value: string): string {
  const relative = /^(\d+)\s*([mhd])$/.exec(value.trim());
  if (!relative) return new Date(value).toISOString();
  const ms = { m: 60_000, h: 3_600_000, d: 86_400_000 }[relative[2] as 'm' | 'h' | 'd'];
  return new Date(Date.now() - Number(relative[1]) * ms).toISOString();
}

function credentials(): { apiKey: string; apiUrl: string } {
  if (process.env.LUCIDITY_API_KEY) return { apiKey: process.env.LUCIDITY_API_KEY, apiUrl: process.env.LUCIDITY_API_URL ?? 'https://api.lucidity.build' };
  const config = JSON.parse(readFileSync(join(homedir(), '.lucidity', 'config.json'), 'utf8')) as { apiKey?: string; apiUrl?: string };
  if (!config.apiKey) throw new Error('No API key: set LUCIDITY_API_KEY or pair the daemon (~/.lucidity/config.json).');
  return { apiKey: config.apiKey, apiUrl: config.apiUrl ?? 'https://api.lucidity.build' };
}

const { apiKey, apiUrl } = credentials();
const params = new URLSearchParams({ since: sinceOf(option('since') ?? '6h'), limit: option('limit') ?? '500' });
const response = await fetch(`${apiUrl}/api/command-events?${params}`, { headers: { Authorization: `Bearer ${apiKey}` } });
if (!response.ok) throw new Error(`The API answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
const { events } = (await response.json()) as { events: CommandEvent[] };
console.log(summarizeCommandEvents(events));
if (events.length) console.log(`\n${formatCommandEvents(events)}`);
