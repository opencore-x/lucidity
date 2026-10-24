import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

const SETUP_TIMEOUT_MS = 15 * 60 * 1000;

/** Wildcards are honoured in the file name only: `.env*` and `apps/api/.env.*` work, `**` does not. */
function matches(repoRoot: string, pattern: string): string[] {
  const clean = posix.normalize(pattern);
  if (clean.startsWith('..') || clean.startsWith('/')) return [];
  const dir = posix.dirname(clean);
  if (/[*?]/.test(dir)) return [];
  const name = new RegExp(`^${posix.basename(clean).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  const from = join(repoRoot, dir);
  if (!existsSync(from)) return [];
  return readdirSync(from)
    .filter((entry) => name.test(entry) && statSync(join(from, entry)).isFile())
    .map((entry) => posix.join(dir, entry));
}

/** The files the copy list matches in the repository right now. */
export function matchedFiles(repoRoot: string, include: string[]): string[] {
  return [...new Set(include.flatMap((pattern) => matches(repoRoot, pattern)))];
}

/** Copy the repository's listed files into the worktree. A file already there is never overwritten. */
export function copyIncludedFiles(repoRoot: string, worktree: string, include: string[]): string[] {
  const copied: string[] = [];
  for (const file of matchedFiles(repoRoot, include)) {
    const to = join(worktree, file);
    if (existsSync(to)) continue;
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(repoRoot, file), to);
    copied.push(file);
  }
  return copied;
}

/** Run one of the repository's commands (setup or archive) in the worktree. */
export async function runSetupScript(repoRoot: string, worktree: string, name: string, setup: string, port?: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', setup], {
      cwd: worktree, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, LUCIDITY_ROOT_PATH: repoRoot, LUCIDITY_WORKTREE_PATH: worktree, LUCIDITY_WORKTREE_NAME: name,
        ...(port ? { LUCIDITY_PORT: String(port) } : {}) },
    });
    let error: Error | undefined, stderr = '', bytes = 0;
    const stop = (reason: string) => {
      error ??= new Error(reason);
      // Stop the entire setup process group before a corrected destination can start.
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch { /* already exited */ }
    };
    const abort = () => stop('Workspace setup was stopped.');
    const timer = setTimeout(() => stop('Workspace setup timed out.'), SETUP_TIMEOUT_MS);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    child.on('error', (failure) => { error = failure; });
    child.stdout.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > 32 * 1024 * 1024) stop('Workspace setup output is too large.'); });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
      bytes += chunk.length; if (bytes > 32 * 1024 * 1024) stop('Workspace setup output is too large.');
    });
    child.on('close', (code) => {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      if (error || code !== 0) reject(Object.assign(error ?? new Error(`Workspace setup exited with ${code}.`), { stderr }));
      else resolve();
    });
  });
}
