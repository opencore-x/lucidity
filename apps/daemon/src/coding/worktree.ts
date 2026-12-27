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
  /** Variables the turn's agent runs with, such as the worktree's port block. */
  env?: Record<string, string>;
}

async function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, env: env ?? process.env });
  return stdout;
}

/** A git-safe segment from a repo id — keeps branch + path names valid and stable. */
function slug(repoId: string): string {
  return repoId.replace(/[^A-Za-z0-9._-]/g, '-');
}

/** The stable branch name for a coding session. The repository's main session is
 *  `lucid/<repo>`; a worktree gets `wt/<repo>/<workerId>`.
 *
 *  Worktrees live under their own `wt/` namespace instead of `lucid/<repo>/…` because a git
 *  ref can't be both a leaf and a directory, so `lucid/<repo>` and `lucid/<repo>/<workerId>`
 *  cannot both exist. */
export function sessionBranch(repoId: string, workerId?: string): string {
  return workerId
    ? `wt/${slug(repoId)}/${slug(workerId)}`
    : `lucid/${slug(repoId)}`;
}

/** The stable folder for a coding session (constant across turns, so `--resume` resolves).
 *  The main session lives at `<base>/<repo>`; a worktree at `<base>/wt/<repo>/<workerId>`, a
 *  sibling of it and never nested inside it (which would put a checkout within a checkout).
 *  `baseDir` overrides the default root (tests point it at a temp dir). */
export function sessionWorktreePath(
  repoId: string,
  baseDir: string = WORKTREE_BASE,
  workerId?: string,
): string {
  return workerId
    ? join(baseDir, 'wt', slug(repoId), slug(workerId))
    : join(baseDir, slug(repoId));
}

/** The branch checked out in `repoRoot`, including before its first commit, or `HEAD` when detached. */
export async function currentBranch(repoRoot: string): Promise<string> {
  return (await git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
    .catch(() => git(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']))).trim();
}

export async function workspaceBranchExists(repoRoot: string, repoId: string, workerId?: string): Promise<boolean> {
  return git(repoRoot, ['show-ref', '--verify', `refs/heads/${sessionBranch(repoId, workerId)}`]).then(() => true, () => false);
}

/** Only a missing symbolic branch is unborn. Propagate broken refs and Git errors. */
async function checkoutHead(root: string): Promise<string | null> {
  try {
    return (await git(root, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  } catch (error) {
    const ref = (await git(root, ['symbolic-ref', '-q', 'HEAD'])).trim();
    if (ref.startsWith('refs/heads/')) {
      try { await git(root, ['show-ref', '--verify', '--quiet', ref]); }
      catch (missing) { if ((missing as { code?: number }).code === 1) return null; }
    }
    throw error;
  }
}

async function localBase(root: string) {
  const sha = await checkoutHead(root);
  return sha ? { ref: 'HEAD', sha } : undefined;
}

/** An empty origin has no default commit. Diagnose it before asking for a base override. */
export async function workspaceBase(repoRoot: string, configured?: string): Promise<{ ref: string; sha: string } | undefined> {
  const remotes = (await git(repoRoot, ['remote'])).trim().split('\n');
  if (!remotes.includes('origin')) {
    if (configured) throw new Error('The configured workspace base requires an origin remote.');
    return localBase(repoRoot);
  }
  let ref = configured;
  if (ref) {
    await git(repoRoot, ['fetch', 'origin']);
  } else {
    const [fetch, remote] = await Promise.allSettled([
      git(repoRoot, ['fetch', 'origin']),
      git(repoRoot, ['ls-remote', '--symref', 'origin', 'HEAD', 'refs/heads/*']),
    ]);
    if (fetch.status === 'rejected') throw fetch.reason;
    if (remote.status === 'rejected') throw remote.reason;
    const branch = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(remote.value)?.[1];
    if (branch) ref = branch;
    else {
      const heads = [...remote.value.matchAll(/^[0-9a-f]+\trefs\/heads\/(.+)$/gm)];
      if (!remote.value.trim()) return localBase(repoRoot);
      if (heads.length !== 1) throw new Error('Origin has no usable default branch. Choose a base branch in repository settings.');
      ref = heads[0]![1]!;
    }
    ref = `origin/${ref}`;
  }
  if (!ref.startsWith('origin/')) ref = `origin/${ref}`;
  const sha = (await git(repoRoot, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`])).trim();
  return { ref, sha };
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

/** Resolve a persistent workspace. Provider session changes never reset its files. */
export async function ensureWorkspace(
  repoRoot: string,
  repoId: string,
  opts: {
    mode?: WorkspaceMode;
    /** Legacy callers may pass this; conversation resets never reset a workspace. */
    fresh?: boolean;
    /** null restores a worktree archived before its first commit. */
    startPoint?: string | null;
    baseDir?: string;
    /** Present → that worktree's own folder and branch. Absent → the main session. */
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

  if (existsSync(path)) {
    return { path, branch: await currentBranch(path), mode };
  }
  // Recover branches left behind by the old automatic delivery path.
  const existing = await git(repoRoot, ['show-ref', '--verify', `refs/heads/${branch}`])
    .then(() => true, () => false);
  if (existing) await git(repoRoot, ['worktree', 'add', path, branch]);
  else {
    const start = opts.startPoint === undefined ? await checkoutHead(repoRoot) : opts.startPoint;
    await git(repoRoot, start
      ? ['worktree', 'add', '-b', branch, path, start]
      : ['worktree', 'add', '--orphan', '-b', branch, path]);
  }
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
 * In-place commits are made by the agent as coherent changes are completed. This
 * additional recovery point also covers edits it deliberately left uncommitted, without
 * sweeping them into branch history. Each snapshot parents the last, so turns are walkable with `git log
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

/** Where an archived worker's files are parked. Under `refs/lucid/`, so no branch or push sees it. */
export function archivedWorktreeRef(workerId: string): string {
  return `refs/lucid/archived/${slug(workerId)}`;
}

async function cleanArchiveTree(path: string, head: string): Promise<string | undefined> {
  const status = await git(path, ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false',
    'status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=none', '--no-renames']);
  if (status) return;
  // Status can hide edits behind index flags. The empty-index snapshot also omits
  // tracked paths that match ignore rules, so those need the full snapshot too.
  const [entries, ignored] = await Promise.all([
    git(path, ['ls-files', '-v', '-z']),
    git(path, ['ls-files', '--cached', '--ignored', '--exclude-standard', '-z']),
  ]);
  if (!ignored && !entries.split('\0').some(entry => entry && !entry.startsWith('H '))) return `${head}^{tree}`;
}

/**
 * Free an archived worker's folder. Its full working state (tracked, staged and untracked,
 * gitignored files excluded) is parked first as a commit on top of the worktree's HEAD, so
 * uncommitted work survives. The branch stays. Throws before removing anything if the
 * snapshot cannot be written.
 */
export async function archiveWorktree(repoRoot: string, ws: Workspace, workerId: string, opts: { deleteBranch?: boolean } = {}): Promise<void> {
  if (ws.mode === 'in-place' || resolve(ws.path) === resolve(repoRoot)) {
    throw new Error(`refusing to remove the repo checkout itself: ${ws.path}`);
  }
  if (!existsSync(ws.path)) return;
  const head = await checkoutHead(ws.path);
  const clean = head ? await cleanArchiveTree(ws.path, head).catch(() => undefined) : undefined;
  const tree = clean ?? await snapshotTree(ws);
  const sha = (await git(ws.path, ['commit-tree', tree, ...(head ? ['-p', head] : []), '-m', 'Archived worktree'])).trim();
  await git(repoRoot, ['update-ref', archivedWorktreeRef(workerId), sha]);
  await git(repoRoot, ['worktree', 'remove', '--force', ws.path]);
  // The snapshot's parent is the branch tip, so the branch can be re-created from it on restore.
  if (head && opts.deleteBranch) await git(repoRoot, ['branch', '-D', ws.branch]).catch(() => {});
}

/** A parentless snapshot represents an unborn branch. Missing snapshots return undefined. */
export async function archivedHead(repoRoot: string, workerId: string): Promise<string | null | undefined> {
  const ref = archivedWorktreeRef(workerId);
  try { await git(repoRoot, ['show-ref', '--verify', '--quiet', ref]); }
  catch (error) {
    if ((error as { code?: number }).code === 1) return undefined;
    throw error;
  }
  return (await git(repoRoot, ['log', '-1', '--format=%P', ref])).trim() || null;
}

/**
 * What deleting an archived worker would lose: commits on its branch (or, when the branch was
 * deleted on archive, on the commit its snapshot was taken from) that are in none of `baseRefs`,
 * the remote default branch or the branch's own remote copy, plus whether the snapshot holds
 * files that were never committed.
 *
 * A commit whose change is already in the base under another sha does not count, so a branch
 * that was rebase-merged reads as merged. A squash merge cannot be recognised this way and
 * still counts. Remote refs are refreshed first when anything looks unmerged, since a pull
 * request merged on GitHub is only visible after a fetch; offline, the last fetched state is used.
 */
export async function unmergedArchivedWork(
  repoRoot: string,
  workerId: string,
  branch: string,
  baseRefs: (string | undefined)[] = [],
): Promise<{ commits: number; uncommitted: boolean }> {
  const sha = (ref: string) =>
    git(repoRoot, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]).then((s) => s.trim() || undefined, () => undefined);
  const present = async (refs: (string | undefined)[]) =>
    [...new Set((await Promise.all(refs.map((ref) => (ref ? sha(ref) : undefined)))).filter((s): s is string => !!s))];
  const snapshot = archivedWorktreeRef(workerId);
  const parent = await archivedHead(repoRoot, workerId);
  const uncommitted = parent === null
    ? !!(await git(repoRoot, ['ls-tree', '--name-only', snapshot]))
    : !!parent && (await git(repoRoot, ['rev-parse', `${snapshot}^{tree}`])) !== (await git(repoRoot, ['rev-parse', `${parent}^{tree}`]));
  const tips = await present([`refs/heads/${branch}`, `${snapshot}^`]);
  if (!tips.length) return { commits: 0, uncommitted };
  const kept = async () => {
    const remoteDefault = await git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).then((s) => s.trim(), () => '');
    const refs = await present([
      ...baseRefs.flatMap((ref) => (!ref || ref === 'HEAD' || ref.startsWith('origin/') ? [ref] : [`origin/${ref}`, ref])),
      remoteDefault, remoteDefault && `refs/heads/${remoteDefault.replace(/^origin\//, '')}`,
      `refs/remotes/origin/${branch}`, `${branch}@{upstream}`,
    ]);
    // A repository with no remote and no configured base has only its own checkout to compare against.
    return refs.length ? refs : present(['HEAD']);
  };
  const ahead = async (bases: string[]) =>
    (await git(repoRoot, ['rev-list', '--no-merges', ...tips, '--not', ...bases])).split('\n').filter(Boolean);
  let bases = await kept();
  let commits = await ahead(bases);
  if (commits.length) {
    await exec('git', ['fetch', 'origin'], { cwd: repoRoot, timeout: 20_000 }).catch(() => {});
    bases = await kept();
    commits = await ahead(bases);
  }
  if (commits.length && bases[0]) {
    const applied = new Set(commits);
    for (const tip of tips) {
      const fresh = await git(repoRoot, ['rev-list', '--no-merges', '--cherry-pick', '--right-only', `${bases[0]}...${tip}`]);
      for (const commit of fresh.split('\n')) applied.delete(commit);
    }
    commits = commits.filter((commit) => !applied.has(commit));
  }
  return { commits: commits.length, uncommitted };
}

/** Remove what an archived worker left in the repository: its local branch, if it still has one,
 *  and its snapshot. The remote branch is not touched. */
export async function deleteArchivedWorktree(repoRoot: string, workerId: string, branch: string): Promise<void> {
  // A folder removed by hand still holds its branch until its worktree entry is pruned.
  await git(repoRoot, ['worktree', 'prune']).catch(() => {});
  const exists = await git(repoRoot, ['show-ref', '--verify', `refs/heads/${branch}`]).then(() => true, () => false);
  if (exists) await git(repoRoot, ['branch', '-D', '--end-of-options', branch]);
  await git(repoRoot, ['update-ref', '-d', archivedWorktreeRef(workerId)]);
}

/** Per-file added and removed line counts for everything in a folder that differs from `base`,
 *  committed or not. Tracked files only; a binary file counts as zero lines. */
export async function numstatSince(path: string, base: string): Promise<Map<string, [added: number, removed: number]>> {
  const out = await git(path, ['diff', '--numstat', '-z', base]);
  const stats = new Map<string, [number, number]>();
  for (const row of out.split('\0')) {
    const [added, removed, file] = row.split('\t');
    if (file) stats.set(file, [Number(added) || 0, Number(removed) || 0]);
  }
  return stats;
}

/** What changed between two readings of {@link numstatSince} taken against the same base: the
 *  turn's own work, with whatever was already uncommitted when it started taken out. */
export function turnChangeCounts(
  before: Map<string, [number, number]>,
  after: Map<string, [number, number]>,
): { added: number; removed: number; files: string[] } | undefined {
  let added = 0;
  let removed = 0;
  const files: string[] = [];
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    const [a0, r0] = before.get(file) ?? [0, 0];
    const [a1, r1] = after.get(file) ?? [0, 0];
    if (a0 === a1 && r0 === r1) continue;
    added += Math.max(0, a1 - a0);
    removed += Math.max(0, r1 - r0);
    if (files.length < 40) files.push(file);
  }
  return files.length ? { added, removed, files } : undefined;
}

/** The commit checked out in a folder. */
export async function headSha(path: string): Promise<string> {
  return (await git(path, ['rev-parse', 'HEAD'])).trim();
}

/**
 * Put an archived worker's uncommitted files back into its re-created worktree. They return
 * unstaged. If the branch moved while the worker was archived the snapshot no longer fits, so
 * it is left under its ref for a manual `git restore --source` and nothing is overwritten.
 */
export async function restoreArchivedFiles(repoRoot: string, ws: Workspace, workerId: string): Promise<void> {
  const ref = archivedWorktreeRef(workerId);
  const parent = await archivedHead(repoRoot, workerId);
  if (parent === undefined || parent !== await checkoutHead(ws.path)) return;
  if (parent || await git(repoRoot, ['ls-tree', '--name-only', ref]))
    await git(ws.path, ['restore', `--source=${ref}`, '--worktree', '--', '.']);
  await git(repoRoot, ['update-ref', '-d', ref]);
}

/** A review can inspect tracked changes without staging or reading unrelated untracked files. */
export async function reviewDiff(ws: Workspace): Promise<string> {
  const diff = await git(ws.path, ['diff', '--no-ext-diff', '--no-textconv', 'HEAD', '--']);
  const limit = 80_000;
  return diff.length > limit ? diff.slice(0, limit) + '\n[Diff truncated. Read the relevant files for the rest.]' : diff;
}
