import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { WorkspaceMode } from '@lucidity/shared';

const exec = promisify(execFile);

/** Base dir for Lucid's per-session worktrees. A STABLE path per session is
 *  required: Claude Code keys a session's history by its working directory, so
 *  `--resume` only finds the prior turn when cwd is identical across turns. */
const WORKTREE_BASE = join(homedir(), '.lucidity', 'worktrees');

/** Where one coding turn runs. In `worktree` mode this is a linked worktree on the
 *  session's own branch; in `in-place` mode it IS the user's checkout, on whatever
 *  branch they have live. `path` is the turn's cwd either way. */
export interface Workspace {
  /** Absolute path the turn runs in. */
  path: string;
  /** The branch commits land on. `HEAD` when the in-place checkout is detached. */
  branch: string;
  mode: WorkspaceMode;
}

async function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, env: env ?? process.env });
  return stdout;
}

/** A git-safe segment from a repo id — keeps branch + path names valid and stable. */
function slug(repoId: string): string {
  return repoId.replace(/[^A-Za-z0-9._-]/g, '-');
}

/** The stable branch name for a repo's worktree-mode coding session. */
export function sessionBranch(repoId: string): string {
  return `lucid/${slug(repoId)}`;
}

/** The stable worktree path for a repo's coding session (constant across turns).
 *  `baseDir` overrides the default root (tests point it at a temp dir). */
export function sessionWorktreePath(repoId: string, baseDir: string = WORKTREE_BASE): string {
  return join(baseDir, slug(repoId));
}

/** The branch checked out in `repoRoot`, or `HEAD` when detached. */
export async function currentBranch(repoRoot: string): Promise<string> {
  return (await git(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
}

/**
 * Prepare the workspace for a coding turn.
 *
 * `worktree` (default): ensure the persistent worktree for this repo's session exists
 * on its `lucid/<repoId>` branch, at a STABLE path so Claude Code's `--resume` resolves
 * across turns. `fresh: true` (a new session — no resume) resets the branch and worktree
 * to HEAD, discarding any prior session's state. Otherwise the existing worktree is
 * reused as-is so prior turns' commits (files) carry forward; if it's missing (first
 * turn, or pruned), it's created off HEAD.
 *
 * `in-place` (#121): the user's own checkout, on its live branch, uncommitted work and
 * all — the point of the mode is that Lucid continues from where the user left off, so
 * `fresh` resets NOTHING here. It would mean discarding their work.
 */
export async function ensureWorkspace(
  repoRoot: string,
  repoId: string,
  opts: { mode?: WorkspaceMode; fresh?: boolean; baseDir?: string } = {},
): Promise<Workspace> {
  const mode = opts.mode ?? 'worktree';
  if (mode === 'in-place') {
    return { path: resolve(repoRoot), branch: await currentBranch(repoRoot), mode };
  }

  const baseDir = opts.baseDir ?? WORKTREE_BASE;
  const branch = sessionBranch(repoId);
  const path = sessionWorktreePath(repoId, baseDir);
  mkdirSync(baseDir, { recursive: true });

  const present = existsSync(path);
  if (present && !opts.fresh) return { path, branch, mode }; // reuse (resume) — files carry forward

  if (present) await removeWorktree(repoRoot, { path, branch, mode }, { keepBranch: false }); // fresh: wipe old session
  // (Re)create the branch + worktree at the stable path off HEAD.
  await git(repoRoot, ['worktree', 'add', '-B', branch, path, 'HEAD']);
  return { path, branch, mode };
}

/**
 * A tree object capturing the workspace's full current state — tracked, staged, and
 * untracked alike (gitignored files excluded, as always). Built through a throwaway
 * index so the user's real index is never touched: `git add -A` against an empty
 * index walks the working tree and stages everything it finds.
 *
 * This is what makes in-place mode safe. Diffing two such trees, one taken before the
 * turn and one after, isolates exactly what Lucid changed — where the old
 * `git add -A && git diff --cached` would have swept the user's uncommitted work into
 * the turn's diff, and then into its commit.
 *
 * The blobs and tree it writes are unreachable and cost nothing until `git gc`.
 */
export async function snapshotTree(ws: Workspace): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-index-'));
  const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index') };
  try {
    await git(ws.path, ['add', '-A'], env);
    return (await git(ws.path, ['write-tree'], env)).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** This turn's work, as a diff and as the paths it touched — read from a single
 *  post-turn snapshot, so the two can never disagree about what changed. */
export async function turnChanges(ws: Workspace, baseTree: string): Promise<{ diff: string; paths: string[] }> {
  const head = await snapshotTree(ws);
  const [diff, names] = await Promise.all([
    git(ws.path, ['diff', '--no-color', baseTree, head]),
    git(ws.path, ['diff', '--name-only', '-z', baseTree, head]),
  ]);
  return { diff, paths: names.split('\0').filter(Boolean) };
}

/**
 * Commit this turn's work — and only this turn's work. `paths` comes from
 * {@link turnChanges}, so in-place mode leaves the user's unrelated uncommitted
 * changes exactly as it found them: unstaged, unmentioned, uncommitted.
 *
 * (A file Lucid edited that the user had also edited is committed whole. Their
 * changes are interleaved in the same file; there is nothing finer to separate.)
 *
 * Returns false if there was nothing to commit.
 */
export async function commitWorkspace(ws: Workspace, message: string, paths: string[]): Promise<boolean> {
  if (!paths.length) return false;
  try {
    // Stage the pathspec first: `git commit -- <paths>` alone can't see untracked files.
    // Both commands are path-scoped, so no unrelated staged entry is disturbed.
    await git(ws.path, ['add', '-A', '--', ...paths]);
    await git(ws.path, ['commit', '-m', message, '--no-verify', '--', ...paths]);
    return true;
  } catch {
    return false; // nothing staged / empty commit
  }
}

/**
 * Remove the worktree directory. By default also deletes the branch; pass
 * `keepBranch` to preserve it (the changes were committed and are worth keeping).
 * Best-effort — never throws, EXCEPT on the one input that must never be honored.
 *
 * `git worktree remove --force` deletes the directory it is given. Handed a repo
 * root — an in-place workspace, or a miswired worktree path — it would delete the
 * user's real checkout. Refuse loudly rather than trust the caller.
 */
export async function removeWorktree(
  repoRoot: string,
  ws: Workspace,
  opts: { keepBranch?: boolean } = {},
): Promise<void> {
  if (ws.mode === 'in-place' || resolve(ws.path) === resolve(repoRoot)) {
    throw new Error(`refusing to remove the repo checkout itself: ${ws.path}`);
  }
  try {
    await git(repoRoot, ['worktree', 'remove', '--force', ws.path]);
  } catch {
    // ignore — already gone
  }
  if (!opts.keepBranch) {
    try {
      await git(repoRoot, ['branch', '-D', ws.branch]);
    } catch {
      // ignore — branch may not exist
    }
  }
}
