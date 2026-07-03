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
 * Create a throwaway linked worktree on a fresh branch off HEAD. The user's real
 * checkout is untouched — Lucid runs entirely in this separate directory.
 */
export async function createWorktree(repoRoot: string, branch: string): Promise<Worktree> {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-wt-'));
  await git(repoRoot, ['worktree', 'add', '-b', branch, dir, 'HEAD']);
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
