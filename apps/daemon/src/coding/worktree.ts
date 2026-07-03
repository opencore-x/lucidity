import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const exec = promisify(execFile);

/** Base dir for Lucid's per-session worktrees. A STABLE path per session is
 *  required: Claude Code keys a session's history by its working directory, so
 *  `--resume` only finds the prior turn when cwd is identical across turns. */
const WORKTREE_BASE = join(homedir(), '.lucidity', 'worktrees');

export interface Worktree {
  /** Absolute path to the linked worktree directory. */
  path: string;
  branch: string;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

/** A git-safe segment from a repo id — keeps branch + path names valid and stable. */
function slug(repoId: string): string {
  return repoId.replace(/[^A-Za-z0-9._-]/g, '-');
}

/** The stable branch name for a repo's coding session. */
export function sessionBranch(repoId: string): string {
  return `lucid/${slug(repoId)}`;
}

/** The stable worktree path for a repo's coding session (constant across turns).
 *  `baseDir` overrides the default root (tests point it at a temp dir). */
export function sessionWorktreePath(repoId: string, baseDir: string = WORKTREE_BASE): string {
  return join(baseDir, slug(repoId));
}

/**
 * Ensure the persistent worktree for a repo's coding session exists on its
 * `lucid/<repoId>` branch, at a STABLE path so Claude Code's `--resume` resolves
 * across turns. The user's real checkout is untouched — Lucid runs entirely here.
 *
 * `fresh: true` (a new session — no resume) resets the branch and worktree to
 * HEAD, discarding any prior session's state. Otherwise the existing worktree is
 * reused as-is so prior turns' commits (files) carry forward; if it's missing
 * (first turn, or pruned), it's created off HEAD.
 */
export async function ensureSessionWorktree(
  repoRoot: string,
  repoId: string,
  opts: { fresh?: boolean; baseDir?: string } = {},
): Promise<Worktree> {
  const baseDir = opts.baseDir ?? WORKTREE_BASE;
  const branch = sessionBranch(repoId);
  const path = sessionWorktreePath(repoId, baseDir);
  mkdirSync(baseDir, { recursive: true });

  const present = existsSync(path);
  if (present && !opts.fresh) return { path, branch }; // reuse (resume) — files carry forward

  if (present) await removeWorktree(repoRoot, { path, branch }, { keepBranch: false }); // fresh: wipe old session
  // (Re)create the branch + worktree at the stable path off HEAD.
  await git(repoRoot, ['worktree', 'add', '-B', branch, path, 'HEAD']);
  return { path, branch };
}

/** The full diff of everything changed since the session branch's last commit
 *  (staged, unstaged, and new files) — i.e. this turn's incremental work. */
export async function diffWorktree(wt: Worktree): Promise<string> {
  await git(wt.path, ['add', '-A']); // stage so untracked files appear in the diff
  return git(wt.path, ['diff', '--cached']);
}

/** Commit the staged changes onto the worktree's branch. Returns false if nothing to commit. */
export async function commitWorktree(wt: Worktree, message: string): Promise<boolean> {
  try {
    await git(wt.path, ['commit', '-m', message, '--no-verify']);
    return true;
  } catch {
    return false; // nothing staged / empty commit
  }
}

/**
 * Remove the worktree directory. By default also deletes the branch; pass
 * `keepBranch` to preserve it (the changes were committed and are worth keeping).
 * Best-effort — never throws.
 */
export async function removeWorktree(repoRoot: string, wt: Worktree, opts: { keepBranch?: boolean } = {}): Promise<void> {
  try {
    await git(repoRoot, ['worktree', 'remove', '--force', wt.path]);
  } catch {
    // ignore — already gone
  }
  if (!opts.keepBranch) {
    try {
      await git(repoRoot, ['branch', '-D', wt.branch]);
    } catch {
      // ignore — branch may not exist
    }
  }
}
