import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

const exec = promisify(execFile);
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
export async function runSetupScript(repoRoot: string, worktree: string, name: string, setup: string, port?: number): Promise<void> {
  await exec('/bin/sh', ['-c', setup], {
    cwd: worktree,
    timeout: SETUP_TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, LUCIDITY_ROOT_PATH: repoRoot, LUCIDITY_WORKTREE_PATH: worktree, LUCIDITY_WORKTREE_NAME: name,
      ...(port ? { LUCIDITY_PORT: String(port) } : {}) },
  });
}
