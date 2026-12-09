import type { IPty, IPtyForkOptions, IWindowsPtyForkOptions } from 'node-pty';
import { prepareTerminalHelper } from '../editor/terminals.js';

export type LoginSpawn = (file: string, args: string[], options: IPtyForkOptions | IWindowsPtyForkOptions) => IPty;
export const LOGIN_OUTPUT_LIMIT = 60_000;
// Wide enough that a sign-in URL or a pasted token never wraps across lines.
const COLUMNS = 500;

export interface LoginPty {
  write(data: string): void;
  kill(): void;
  exited: Promise<number>;
}

export async function spawnLoginPty(
  file: string, args: string[], options: { env: NodeJS.ProcessEnv; cwd: string; spawn?: LoginSpawn },
  onOutput: (chunk: string) => void,
): Promise<LoginPty> {
  let spawn = options.spawn;
  if (!spawn) { await prepareTerminalHelper(); spawn = (await import('node-pty')).spawn; }
  const env = Object.fromEntries(Object.entries({ ...options.env, TERM: 'xterm-256color' }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  const pty = spawn(file, args, { cwd: options.cwd, cols: COLUMNS, rows: 40, env, name: 'xterm-256color' });
  pty.onData(onOutput);
  const exited = new Promise<number>(resolve => pty.onExit(event => resolve(event.exitCode)));
  return { write: data => pty.write(data), kill: () => { try { pty.kill(); } catch { /* already exited */ } }, exited };
}

export function stripTerminalCodes(text: string): string {
  return text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, '');
}

/** First https URL in the output, as a plain string the view schema accepts. */
export function firstUrl(text: string): string | undefined {
  const match = stripTerminalCodes(text).match(/https:\/\/[^\s"'<>]+/);
  if (!match) return undefined;
  try { return new URL(match[0]).toString(); } catch { return undefined; }
}

export function tail(text: string, limit = LOGIN_OUTPUT_LIMIT): string {
  return text.length > limit ? text.slice(text.length - limit) : text;
}
