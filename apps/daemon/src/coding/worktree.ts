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

/** The stable branch name for a coding session. A bare repo session is `lucid/<repo>`;
 *  a conductor's worker gets `fleet/<repo>/<workerId>` (the workerId is the fleet
 *  subtask's id), so N workers on one repo hold N isolated branches.
 *
 *  Workers deliberately live under a SEPARATE `fleet/` namespace rather than nested
 *  under `lucid/<repo>/…`: a git ref can't be both a leaf and a directory, so a
 *  branch `lucid/<repo>` and a branch `lucid/<repo>/<workerId>` are mutually
 *  exclusive (the D/F conflict). Keeping workers under `fleet/` leaves the bare
 *  `lucid/<repo>` — the classic single session AND the fleet's integration target,
 *  the one branch a fleet PR opens from — untouched. `workerId` absent → the classic
 *  branch, byte-for-byte as before. */
export function sessionBranch(repoId: string, workerId?: string): string {
  return workerId
    ? `fleet/${slug(repoId)}/${slug(workerId)}`
    : `lucid/${slug(repoId)}`;
}

/** The stable worktree path for a coding session (constant across turns, so `--resume`
 *  resolves). A bare session lives at `<base>/<repo>`; a worker at
 *  `<base>/fleet/<repo>/<workerId>` — a sibling of the bare worktree, never nested
 *  inside it (which would put a checkout within a checkout). `baseDir` overrides the
 *  default root (tests point it at a temp dir); `workerId` absent → the classic path. */
export function sessionWorktreePath(
  repoId: string,
  baseDir: string = WORKTREE_BASE,
  workerId?: string,
): string {
  return workerId
    ? join(baseDir, 'fleet', slug(repoId), slug(workerId))
    : join(baseDir, slug(repoId));
}

/** The branch checked out in `repoRoot`, or `HEAD` when detached. */
export async function currentBranch(repoRoot: string): Promise<string> {
  return (await git(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
}

/**
 * How many commits this worktree's HEAD carries that `base` doesn't.
 *
 * Tells a worker that actually did work from one that only answered a question. The latter's
 * branch is still sitting exactly on base, and delivering it opens a PR with no commits — which
 * fails, and used to file the worker under "delivered" while it was really waiting on you.
 * Any git trouble answers 1 ("assume it has work"), so a delivery is never lost to a bad read.
 */
export async function commitsAhead(worktreePath: string, base: string): Promise<number> {
  try {
    const out = await git(worktreePath, ['rev-list', '--count', `${base}..HEAD`]);
    const n = Number.parseInt(out.trim(), 10);
    return Number.isFinite(n) ? n : 1;
  } catch {
    return 1;
  }
}

/**
 * The subjects of the commits this worktree's HEAD carries over `base`, OLDEST first.
 *
 * This is the only account of what a worker actually changed that outlives its run: the daemon
 * may have restarted, and a steered worker is delivered from an entirely different turn, but the
 * commits are on its branch either way. `codeCommitMessage` builds each subject out of Lucid's
 * own summary, so they read as a changelog rather than as the request.
 *
 * Any git trouble answers empty, so a caller falls back to whatever it had rather than failing
 * a delivery over a title.
 */
export async function commitSubjects(worktreePath: string, base: string): Promise<string[]> {
  try {
    const out = await git(worktreePath, ['log', '--reverse', '--format=%s', `${base}..HEAD`]);
    return out
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Canonical `https://github.com/owner/repo` for a git remote URL, or undefined when it isn't a
 *  github.com remote. Normalises the three spellings and strips a trailing `.git`:
 *    git@github.com:owner/repo.git          (scp-like SSH)
 *    ssh://git@github.com/owner/repo.git
 *    https://[token@]github.com/owner/repo.git
 *  Kept pure (no git call) so the normalisation is unit-testable. */
export function githubWebUrlFromRemote(raw: string): string | undefined {
  const url = raw.trim();
  if (!url) return undefined;
  const m =
    url.match(/^git@([^:]+):(.+)$/) ??
    url.match(/^ssh:\/\/git@([^/]+)\/(.+)$/) ??
    url.match(/^https?:\/\/(?:[^@]+@)?([^/]+)\/(.+)$/);
  if (!m || m[1] !== 'github.com') return undefined; // the fab is GitHub-specific
  const path = (m[2] ?? '').replace(/\.git$/, '').replace(/\/$/, '');
  return path ? `https://github.com/${path}` : undefined;
}

/** The repo's GitHub web base (e.g. `https://github.com/owner/repo`), derived from its `origin`
 *  remote, or undefined when there's no origin or it isn't a github.com remote. Deliberately uses
 *  `git remote` rather than `gh` so it needs no auth and works even when `gh` is absent — the phone
 *  appends `/pulls`, `/issues`, `/projects` to jump straight there. */
export async function repoWebUrl(repoRoot: string): Promise<string | undefined> {
  const raw = await git(repoRoot, ['remote', 'get-url', 'origin']).catch(() => '');
  return githubWebUrlFromRemote(raw);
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
  opts: {
    mode?: WorkspaceMode;
    fresh?: boolean;
    baseDir?: string;
    /** Conductor worker id (the fleet subtask's id). Present → an isolated per-worker
     *  worktree/branch so N workers run in parallel on one repo. Absent → the classic
     *  single session, unchanged. */
    workerId?: string;
  } = {},
): Promise<Workspace> {
  const mode = opts.mode ?? 'worktree';
  if (mode === 'in-place') {
    return { path: resolve(repoRoot), branch: await currentBranch(repoRoot), mode };
  }

  const baseDir = opts.baseDir ?? WORKTREE_BASE;
  const branch = sessionBranch(repoId, opts.workerId);
  const path = sessionWorktreePath(repoId, baseDir, opts.workerId);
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
 *  post-turn snapshot, so the two can never disagree about what changed. The `tree`
 *  is that snapshot, returned so a caller can park it ({@link recordTurnSnapshot})
 *  rather than read the workspace a second time. */
export async function turnChanges(ws: Workspace, baseTree: string): Promise<{ diff: string; paths: string[]; tree: string }> {
  const head = await snapshotTree(ws);
  const [diff, names] = await Promise.all([
    git(ws.path, ['diff', '--no-color', baseTree, head]),
    git(ws.path, ['diff', '--name-only', '-z', baseTree, head]),
  ]);
  return { diff, paths: names.split('\0').filter(Boolean), tree: head };
}

/** Where in-place turn snapshots are chained. Under `refs/lucid/`, so it is invisible to
 *  `git log`, `git branch`, and a `git push` of the user's refspecs. */
export function turnSnapshotRef(repoId: string): string {
  return `refs/lucid/turns/${slug(repoId)}`;
}

/**
 * Park this turn's tree as a commit under {@link turnSnapshotRef}, touching neither the
 * branch, the index, nor the working tree.
 *
 * In-place mode leaves the user's checkout dirty rather than committing onto their branch
 * (#128) — but auto mode never stops to ask, so a turn still needs somewhere to rewind to.
 * That's this: a rewind point that never enters the history the user is about to open a PR
 * from. Each snapshot parents the last, so a session's turns are walkable with `git log
 * refs/lucid/turns/<repoId>` and recoverable with `git restore --source=<sha> -- <paths>`.
 *
 * Returns the new sha, or null if git refused (never fatal — the turn's work is on disk).
 */
export async function recordTurnSnapshot(ws: Workspace, repoId: string, tree: string, message: string): Promise<string | null> {
  const ref = turnSnapshotRef(repoId);
  try {
    // `--verify --quiet` exits non-zero on the first turn, when the ref doesn't exist yet.
    const parent = await git(ws.path, ['rev-parse', '--verify', '--quiet', ref]).then((s) => s.trim(), () => '');
    const sha = (await git(ws.path, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message])).trim();
    await git(ws.path, ['update-ref', ref, sha]);
    return sha;
  } catch {
    return null;
  }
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
