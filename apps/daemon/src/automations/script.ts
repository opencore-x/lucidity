/**
 * Runs an approved script. This limits what the script is handed, not what it can reach: it runs
 * as the person who owns the computer.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import type { AutomationRunData, AutomationScript } from '@lucidity/shared';

export const OUTPUT_LIMIT_BYTES = 64 * 1024;
const KEPT_OUTPUT_CHARS = 8000;

function interpreter(runtime: string): [string, string[]] {
  if (runtime === 'node') return [process.execPath, ['-']];
  if (runtime === 'python') return [process.platform === 'win32' ? 'python' : 'python3', ['-I', '-']];
  if (runtime === 'shell' && process.platform !== 'win32') return ['/bin/sh', ['-s']];
  throw new Error(`This computer cannot run ${runtime} scripts.`);
}

/** Built from nothing, so no Lucidity key, provider token or daemon setting can leak into it. */
export function scriptEnvironment(directory: string): NodeJS.ProcessEnv {
  if (process.platform === 'win32')
    return {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      USERPROFILE: homedir(),
      TEMP: directory,
      TMP: directory,
    };
  return {
    PATH: '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: homedir(),
    LANG: 'en_US.UTF-8',
    TMPDIR: directory,
  };
}

function killTree(pid: number) {
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/T', '/F', '/PID', String(pid)]).unref();
    else process.kill(-pid, 'SIGKILL');
  } catch {
    /* Already gone. */
  }
}

/** The last line of output, when it is a flat JSON object, is what later runs compare. */
export function scriptValues(output: string): Record<string, number | string> | undefined {
  const last = output.trimEnd().split('\n').at(-1) ?? '';
  try {
    const parsed: unknown = JSON.parse(last);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const values = Object.entries(parsed)
      .filter((entry): entry is [string, number | string] =>
        typeof entry[1] === 'string' || Number.isFinite(entry[1]))
      .slice(0, 8)
      .map(([name, value]) => [name.slice(0, 40), typeof value === 'string' ? value.slice(0, 80) : value]);
    return values.length ? Object.fromEntries(values) : undefined;
  } catch {
    return;
  }
}

export async function runScript(
  script: AutomationScript,
  directory: string,
  signal: AbortSignal,
): Promise<NonNullable<AutomationRunData['script']>> {
  signal.throwIfAborted();
  const [command, args] = interpreter(script.runtime);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: directory,
      env: scriptEnvironment(directory),
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    let size = 0,
      timedOut = false,
      truncated = false;
    const stop = () => child.pid && killTree(child.pid);
    const collect = (chunk: Buffer) => {
      if (truncated) return;
      chunks.push(chunk.subarray(0, OUTPUT_LIMIT_BYTES - size));
      size += chunk.length;
      if (size > OUTPUT_LIMIT_BYTES) {
        truncated = true;
        stop();
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, script.timeoutSeconds * 1000);
    let drain: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timer);
      clearTimeout(drain);
      signal.removeEventListener('abort', stop);
    };
    signal.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.stdin.on('error', () => {});
    child.stdin.end(script.source);
    child.on('error', (error) => {
      done();
      reject(new Error(`Could not start the script: ${error.message}`));
    });
    // Anything the script left running in the background goes with it.
    child.on('exit', () => {
      stop();
      // A process that left the group can still hold the pipes open.
      drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, 2000);
    });
    child.on('close', (exitCode) => {
      done();
      if (signal.aborted) return reject(signal.reason);
      const output = Buffer.concat(chunks).toString('utf8');
      const values = scriptValues(output);
      resolve({
        exitCode,
        timedOut,
        truncated,
        output: output.slice(-KEPT_OUTPUT_CHARS),
        ...(values ? { values } : {}),
      });
    });
  });
}
