import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exec = promisify(execFile);

export interface Worktree {
  /** Absolute path to the linked worktree directory. */
  path: string;
  branch: string;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

/**
 * Create a linked worktree for a coding turn. The user's real checkout is
 * untouched — Lucid runs entirely in this separate directory.
 *
 * `existing: true` re-attaches the session's branch (carrying prior turns' commits
 * forward — continuity of files); otherwise it (re)creates the branch off HEAD for
 * a fresh session. If re-attaching fails (branch pruned/never existed), it falls
 * back to a fresh branch so a turn never hard-fails on a missing session branch.
 */
export async function createWorktree(
  repoRoot: string,
  branch: string,
  opts: { existing?: boolean } = {},
): Promise<Worktree> {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-wt-'));
  if (opts.existing) {
    try {
      await git(repoRoot, ['worktree', 'add', dir, branch]);
      return { path: dir, branch };
    } catch {
      // Branch gone — fall through and start it fresh off HEAD.
    }
  }
  await git(repoRoot, ['worktree', 'add', '-B', branch, dir, 'HEAD']);
  return { path: dir, branch };
}

/** The full diff of everything the turn changed (staged, unstaged, and new files). */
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
