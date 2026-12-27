import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ensureWorkspace,
  snapshotTree,
  turnChanges,
  commitWorkspace,
  recordTurnSnapshot,
  turnSnapshotRef,
  removeWorktree,
  archiveWorktree,
  unmergedArchivedWork,
  deleteArchivedWorktree,
  currentBranch,
  sessionBranch,
  sessionWorktreePath,
  turnChangeCounts,
  githubWebUrlFromRemote,
  repoWebUrl,
  type Workspace,
} from './worktree.js';

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}

function initRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-repo-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'a@b.c']);
  git(dir, ['config', 'user.name', 'test']);
  writeFileSync(join(dir, 'README.md'), '# hi\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'init']);
  return dir;
}

/** A throwaway worktree-base dir so tests never touch ~/.lucidity/worktrees. */
function tmpBase(): string {
  return mkdtempSync(join(tmpdir(), 'lucid-wtbase-'));
}

/** Run one turn's bookkeeping around `work`: snapshot, mutate, diff, commit. */
async function turn(ws: Workspace, message: string, work: () => void) {
  const base = await snapshotTree(ws);
  work();
  const { diff, paths } = await turnChanges(ws, base);
  const committed = diff.trim() ? await commitWorkspace(ws, message, paths) : false;
  return { diff, paths, committed };
}

test('session worktree: create → diff includes new file → stable path across calls', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const ws = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir });
    assert.ok(existsSync(ws.path), 'worktree dir exists');
    assert.equal(ws.branch, 'lucid/osm');
    assert.equal(ws.mode, 'worktree');

    const { diff } = await turn(ws, 'turn', () => writeFileSync(join(ws.path, 'new.txt'), 'hello\n'));
    assert.ok(diff.includes('new.txt'), 'diff names the new (untracked) file');
    assert.ok(diff.includes('hello'), 'diff includes the added content');

    // A resumed turn returns the SAME path (constant cwd → --resume can resolve).
    const again = await ensureWorkspace(repo, 'osm', { baseDir });
    assert.equal(again.path, ws.path, 'resumed turn reuses the stable worktree path');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test("session continuity: a resumed turn sees the prior turn's committed file at the same path", async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const t1 = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir });
    const r1 = await turn(t1, 'turn 1', () => writeFileSync(join(t1.path, 'turn1.txt'), 'from turn 1\n'));
    assert.equal(r1.committed, true);

    const t2 = await ensureWorkspace(repo, 'osm', { baseDir });
    assert.equal(t2.path, t1.path, 'same stable path');
    assert.equal(readFileSync(join(t2.path, 'turn1.txt'), 'utf8'), 'from turn 1\n');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('fresh provider session preserves existing workspace commits and dirty files', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const t1 = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir });
    await turn(t1, 'stale', () => writeFileSync(join(t1.path, 'stale.txt'), 'old session\n'));

    writeFileSync(join(t1.path, 'draft.txt'), 'unfinished');
    const head = git(t1.path, ['rev-parse', 'HEAD']);
    const t2 = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir });
    assert.equal(t2.path, t1.path);
    assert.equal(git(t2.path, ['rev-parse', 'HEAD']), head);
    assert.equal(readFileSync(join(t2.path, 'draft.txt'), 'utf8'), 'unfinished');
    assert.ok(existsSync(join(t2.path, 'stale.txt')));
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('removeWorktree tears down the dir and (by default) the branch', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const ws = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir });
    await removeWorktree(repo, ws);
    assert.ok(!existsSync(ws.path), 'worktree dir removed');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// ---- in-place mode (#121) --------------------------------------------------

test('in-place: an unborn branch opens without creating commits or changing staged files', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'lucid-unborn-'));
  try {
    git(repo, ['init', '-q', '-b', 'feature/start']);
    writeFileSync(join(repo, 'staged.txt'), 'staged work\n');
    git(repo, ['add', 'staged.txt']);
    writeFileSync(join(repo, 'staged.txt'), 'unstaged work\n');
    writeFileSync(join(repo, 'notes.txt'), 'untracked notes\n');
    const index = readFileSync(join(repo, '.git', 'index'));
    const status = git(repo, ['status', '--porcelain']);

    const ws = await ensureWorkspace(repo, 'new', { mode: 'in-place' });
    assert.deepEqual(ws, { path: repo, branch: 'feature/start', mode: 'in-place' });
    assert.equal(git(repo, ['rev-list', '--all', '--count']).trim(), '0');
    assert.equal(git(repo, ['for-each-ref']).trim(), '');
    assert.deepEqual(readFileSync(join(repo, '.git', 'index')), index);
    assert.equal(git(repo, ['status', '--porcelain']), status);
    assert.equal(readFileSync(join(repo, 'staged.txt'), 'utf8'), 'unstaged work\n');
    assert.equal(readFileSync(join(repo, 'notes.txt'), 'utf8'), 'untracked notes\n');
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('in-place: a directory without Git still fails workspace preparation', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'lucid-not-repo-'));
  try {
    await assert.rejects(ensureWorkspace(repo, 'missing', { mode: 'in-place' }), /not a git repository/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('in-place: workspace is the checkout on its live branch, and fresh resets nothing', async () => {
  const repo = initRepo();
  try {
    git(repo, ['checkout', '-qb', 'feature/wip']);
    writeFileSync(join(repo, 'wip.txt'), 'my unfinished work\n'); // uncommitted, untracked

    // `fresh: true` is what a new conversation passes. In-place it must NOT reset.
    const ws = await ensureWorkspace(repo, 'osm', { mode: 'in-place', fresh: true });
    assert.equal(ws.path, repo, 'workspace is the checkout itself');
    assert.equal(ws.branch, 'feature/wip', 'on the live branch');
    assert.equal(ws.mode, 'in-place');
    assert.equal(readFileSync(join(repo, 'wip.txt'), 'utf8'), 'my unfinished work\n', 'WIP survived');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("in-place: the turn's diff and commit exclude the user's uncommitted work", async () => {
  const repo = initRepo();
  try {
    // The user leaves the Mac mini mid-refactor: one untracked file, one dirty tracked file.
    writeFileSync(join(repo, 'wip.txt'), 'my unfinished work\n');
    writeFileSync(join(repo, 'README.md'), '# hi\nmy edit\n');

    const ws = await ensureWorkspace(repo, 'osm', { mode: 'in-place' });
    const { diff, paths, committed } = await turn(ws, 'Lucid: add a module', () =>
      writeFileSync(join(repo, 'lucid.txt'), 'what lucid wrote\n'),
    );

    assert.equal(committed, true);
    assert.deepEqual(paths, ['lucid.txt'], 'only the path Lucid touched');
    assert.ok(diff.includes('lucid.txt'), "diff names Lucid's file");
    assert.ok(!diff.includes('wip.txt'), "diff omits the user's untracked WIP");
    assert.ok(!diff.includes('my edit'), "diff omits the user's dirty tracked file");

    // The commit contains Lucid's file and nothing else.
    const committedFiles = git(repo, ['show', '--name-only', '--format=', 'HEAD']).trim();
    assert.equal(committedFiles, 'lucid.txt');

    // And the user's work is still sitting there, uncommitted, exactly as they left it.
    const status = git(repo, ['status', '--porcelain']);
    assert.ok(status.includes('?? wip.txt'), 'untracked WIP still untracked');
    assert.ok(/^ M README\.md$/m.test(status), 'dirty tracked file still unstaged');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('in-place: gitignored files and the user\'s staged edits survive the turn untouched', async () => {
  const repo = initRepo();
  try {
    writeFileSync(join(repo, '.gitignore'), 'ignored/\n*.log\n');
    writeFileSync(join(repo, 'other.txt'), 'orig\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'setup']);

    // The user's messy tree: one edit STAGED, plus files git is told to ignore.
    writeFileSync(join(repo, 'other.txt'), 'orig\nstaged edit\n');
    git(repo, ['add', 'other.txt']);
    mkdirSync(join(repo, 'ignored'));
    writeFileSync(join(repo, 'ignored', 'creds'), 'secret\n');
    writeFileSync(join(repo, 'debug.log'), 'noise\n');

    const ws = await ensureWorkspace(repo, 'osm', { mode: 'in-place' });
    const { paths } = await turn(ws, 'Lucid: add a file', () => writeFileSync(join(repo, 'lucid.txt'), 'hi\n'));

    assert.deepEqual(paths, ['lucid.txt'], 'ignored files never enter the snapshot');
    assert.equal(git(repo, ['show', '--name-only', '--format=', 'HEAD']).trim(), 'lucid.txt');
    // The pathspec on the commit is what preserves this: an unscoped commit would have
    // swept the staged edit in, and the user would find their work in a "Lucid:" commit.
    assert.equal(git(repo, ['diff', '--cached', '--name-only']).trim(), 'other.txt', 'staged edit still staged');
    assert.ok(existsSync(join(repo, 'ignored', 'creds')), 'ignored file untouched');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('in-place: a turn that changes nothing commits nothing', async () => {
  const repo = initRepo();
  try {
    const ws = await ensureWorkspace(repo, 'osm', { mode: 'in-place' });
    const before = git(repo, ['rev-parse', 'HEAD']).trim();
    const { diff, paths, committed } = await turn(ws, 'no-op', () => {});
    assert.equal(diff.trim(), '');
    assert.deepEqual(paths, []);
    assert.equal(committed, false);
    assert.equal(git(repo, ['rev-parse', 'HEAD']).trim(), before, 'HEAD unmoved');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('in-place: a file Lucid deleted is committed as a deletion', async () => {
  const repo = initRepo();
  try {
    writeFileSync(join(repo, 'doomed.txt'), 'bye\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'add doomed']);

    const ws = await ensureWorkspace(repo, 'osm', { mode: 'in-place' });
    const { paths, committed } = await turn(ws, 'remove it', () => rmSync(join(repo, 'doomed.txt')));

    assert.equal(committed, true);
    assert.deepEqual(paths, ['doomed.txt']);
    assert.equal(git(repo, ['status', '--porcelain']).trim(), '', 'clean tree — the deletion was committed');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('in-place: detached HEAD reports the branch as HEAD rather than failing', async () => {
  const repo = initRepo();
  try {
    git(repo, ['checkout', '-q', '--detach', 'HEAD']);
    const ws = await ensureWorkspace(repo, 'osm', { mode: 'in-place' });
    assert.equal(ws.branch, 'HEAD');
    assert.equal(await currentBranch(repo), 'HEAD');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('removeWorktree refuses to delete a repo checkout', async () => {
  const repo = initRepo();
  try {
    const inPlace = await ensureWorkspace(repo, 'osm', { mode: 'in-place' });
    await assert.rejects(() => removeWorktree(repo, inPlace), /refusing to remove/);

    // Also refused when a worktree-mode workspace is (mis)pointed at the root.
    const miswired: Workspace = { path: repo, branch: 'lucid/osm', mode: 'worktree' };
    await assert.rejects(() => removeWorktree(repo, miswired), /refusing to remove/);

    assert.ok(existsSync(join(repo, 'README.md')), 'checkout untouched');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('recordTurnSnapshot: records the tree without moving the branch or dirtying the index', async () => {
  const repo = initRepo();
  try {
    const ws = await ensureWorkspace(repo, 'osm', { mode: 'in-place' });
    const headBefore = git(repo, ['rev-parse', 'HEAD']).trim();

    const base = await snapshotTree(ws);
    writeFileSync(join(repo, 'new.txt'), 'hello\n');
    const { diff, tree } = await turnChanges(ws, base);
    assert.match(diff, /new\.txt/);

    const sha = await recordTurnSnapshot(ws, 'osm', tree, 'turn one');
    assert.ok(sha, 'snapshot recorded');

    // The user's branch is untouched: same HEAD, and the work is still uncommitted.
    assert.equal(git(repo, ['rev-parse', 'HEAD']).trim(), headBefore, 'HEAD did not move');
    assert.match(git(repo, ['status', '--porcelain']), /\?\? new\.txt/, 'still uncommitted');
    // Nothing was staged on the real index either.
    assert.equal(git(repo, ['diff', '--cached', '--name-only']).trim(), '', 'index clean');

    // But the turn is recoverable from the ref.
    assert.equal(git(repo, ['rev-parse', turnSnapshotRef('osm')]).trim(), sha);
    assert.equal(git(repo, ['show', `${sha}:new.txt`]), 'hello\n');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('recordTurnSnapshot: chains each turn onto the last so a session is walkable', async () => {
  const repo = initRepo();
  try {
    const ws = await ensureWorkspace(repo, 'osm', { mode: 'in-place' });

    const first = await snapshotTree(ws);
    writeFileSync(join(repo, 'a.txt'), 'a\n');
    const one = await recordTurnSnapshot(ws, 'osm', (await turnChanges(ws, first)).tree, 'turn one');

    const second = await snapshotTree(ws);
    writeFileSync(join(repo, 'b.txt'), 'b\n');
    const two = await recordTurnSnapshot(ws, 'osm', (await turnChanges(ws, second)).tree, 'turn two');

    assert.ok(one);
    assert.ok(two);
    assert.notEqual(one, two);
    assert.equal(git(repo, ['rev-parse', `${two}^`]).trim(), one, 'turn two parents turn one');
    // The ref walks both turns, and neither is on any branch.
    const log = git(repo, ['log', '--format=%s', turnSnapshotRef('osm')]).trim().split('\n');
    assert.deepEqual(log, ['turn two', 'turn one']);
    assert.equal(git(repo, ['branch', '--contains', two, '--format=%(refname)']).trim(), '', 'not on a branch');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('recordTurnSnapshot: the first turn has no parent', async () => {
  const repo = initRepo();
  try {
    const ws = await ensureWorkspace(repo, 'osm', { mode: 'in-place' });
    const base = await snapshotTree(ws);
    writeFileSync(join(repo, 'a.txt'), 'a\n');
    const sha = await recordTurnSnapshot(ws, 'osm', (await turnChanges(ws, base)).tree, 'first');
    assert.ok(sha);
    assert.equal(git(repo, ['rev-list', '--count', sha]).trim(), '1');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// ---- per-worktree branch and folder --------------------------------

test('the degenerate (no workerId) key is byte-for-byte the classic single session', () => {
  // The no-regression gate: a bare repo session must produce EXACTLY today's branch/path.
  assert.equal(sessionBranch('osm'), 'lucid/osm');
  assert.equal(sessionBranch('osm', undefined), 'lucid/osm');
  assert.equal(sessionWorktreePath('osm', '/base'), '/base/osm');
  assert.equal(sessionWorktreePath('osm', '/base', undefined), '/base/osm');
});

test('a workerId puts the branch and path under a sibling wt/ namespace', () => {
  assert.equal(sessionBranch('osm', 'w1'), 'wt/osm/w1');
  assert.equal(sessionWorktreePath('osm', '/base', 'w1'), '/base/wt/osm/w1');
  // A uuidv7 worker id (the real shape) is already git-safe and passes through.
  assert.equal(
    sessionBranch('osm', '019f861a-91af-7fa8-97bd-a23dafd6513f'),
    'wt/osm/019f861a-91af-7fa8-97bd-a23dafd6513f',
  );
});

test('the bare session branch and a worker branch can coexist (no D/F ref conflict)', async () => {
  // Regression guard for the git constraint that a ref can't be both a leaf and a
  // directory: creating a bare lucid/osm AND a worker must both succeed on one repo.
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const bare = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir });
    const worker = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir, workerId: 'a' });
    assert.equal(bare.branch, 'lucid/osm');
    assert.equal(worker.branch, 'wt/osm/a');
    assert.ok(existsSync(bare.path) && existsSync(worker.path), 'both worktrees created');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('two workers on one repo get isolated worktrees, distinct from each other and the bare session', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const a = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir, workerId: 'a' });
    const b = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir, workerId: 'b' });
    const bare = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir });

    assert.equal(a.branch, 'wt/osm/a');
    assert.equal(b.branch, 'wt/osm/b');
    assert.equal(bare.branch, 'lucid/osm');
    assert.notEqual(a.path, b.path);
    assert.notEqual(a.path, bare.path);
    assert.ok(existsSync(a.path) && existsSync(b.path), 'both worker worktrees exist');

    // Each worker's edits stay in its own worktree — no bleed between lanes.
    await turn(a, 'a', () => writeFileSync(join(a.path, 'a.txt'), 'from a\n'));
    await turn(b, 'b', () => writeFileSync(join(b.path, 'b.txt'), 'from b\n'));
    assert.ok(existsSync(join(a.path, 'a.txt')) && !existsSync(join(a.path, 'b.txt')), "worker a isolated");
    assert.ok(existsSync(join(b.path, 'b.txt')) && !existsSync(join(b.path, 'a.txt')), "worker b isolated");

    // A resumed worker turn returns the SAME per-worker path (stable cwd → --resume works).
    const aAgain = await ensureWorkspace(repo, 'osm', { baseDir, workerId: 'a' });
    assert.equal(aAgain.path, a.path, 'worker a resumes at its stable path');
    assert.equal(readFileSync(join(aAgain.path, 'a.txt'), 'utf8'), 'from a\n');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('githubWebUrlFromRemote normalises the remote spellings and skips non-GitHub', () => {
  const cases: [string, string | undefined][] = [
    ['git@github.com:opencore-x/lucidity.git', 'https://github.com/opencore-x/lucidity'],
    ['https://github.com/opencore-x/lucidity.git', 'https://github.com/opencore-x/lucidity'],
    ['https://github.com/opencore-x/lucidity', 'https://github.com/opencore-x/lucidity'],
    ['ssh://git@github.com/opencore-x/lucidity.git', 'https://github.com/opencore-x/lucidity'],
    // A tokenised HTTPS clone (CI checkouts) still resolves to the plain web base.
    ['https://x-access-token:abc123@github.com/opencore-x/lucidity.git', 'https://github.com/opencore-x/lucidity'],
    ['  git@github.com:opencore-x/lucidity.git\n', 'https://github.com/opencore-x/lucidity'],
    // Not GitHub, or not a usable remote → undefined so the fab's web links stay disabled.
    ['git@gitlab.com:owner/repo.git', undefined],
    ['https://bitbucket.org/owner/repo.git', undefined],
    ['', undefined],
    ['not a url', undefined],
  ];
  for (const [raw, want] of cases) {
    assert.equal(githubWebUrlFromRemote(raw), want, raw);
  }
});

test('repoWebUrl reads the origin remote, and is undefined without one', async () => {
  const repo = initRepo();
  try {
    assert.equal(await repoWebUrl(repo), undefined); // no origin yet
    git(repo, ['remote', 'add', 'origin', 'git@github.com:opencore-x/lucidity.git']);
    assert.equal(await repoWebUrl(repo), 'https://github.com/opencore-x/lucidity');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('a removed legacy worktree reopens its surviving branch without resetting commits', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const first = await ensureWorkspace(repo, 'osm', { baseDir, workerId: 'old-worker' });
    await turn(first, 'work', () => writeFileSync(join(first.path, 'keep.txt'), 'saved'));
    const head = git(first.path, ['rev-parse', 'HEAD']);
    await removeWorktree(repo, first, { keepBranch: true });
    const restored = await ensureWorkspace(repo, 'osm', { baseDir, workerId: 'old-worker', fresh: true });
    assert.equal(git(restored.path, ['rev-parse', 'HEAD']), head);
    assert.equal(readFileSync(join(restored.path, 'keep.txt'), 'utf8'), 'saved');
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(baseDir, { recursive: true, force: true }); }
});

test('an archived worktree in a repository with no remote is measured against its checkout', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const ws = await ensureWorkspace(repo, 'osm', { baseDir, workerId: 'gone' });
    await archiveWorktree(repo, ws, 'gone');
    assert.deepEqual(await unmergedArchivedWork(repo, 'gone', ws.branch), { commits: 0, uncommitted: false });
    const again = await ensureWorkspace(repo, 'osm', { baseDir, workerId: 'gone' });
    await turn(again, 'work', () => writeFileSync(join(again.path, 'keep.txt'), 'saved'));
    writeFileSync(join(again.path, 'draft.txt'), 'unsaved');
    await archiveWorktree(repo, again, 'gone', { deleteBranch: true });
    assert.deepEqual(await unmergedArchivedWork(repo, 'gone', ws.branch), { commits: 1, uncommitted: true });
    await deleteArchivedWorktree(repo, 'gone', ws.branch);
    assert.equal(git(repo, ['for-each-ref', 'refs/lucid/archived', 'refs/heads/wt']), '');
    // Nothing is left to measure or remove, and neither call minds.
    assert.deepEqual(await unmergedArchivedWork(repo, 'gone', ws.branch), { commits: 0, uncommitted: false });
    await deleteArchivedWorktree(repo, 'gone', ws.branch);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(baseDir, { recursive: true, force: true }); }
});

test('archive snapshots files that a clean status can hide', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const ws = await ensureWorkspace(repo, 'osm', { baseDir, workerId: 'hidden-edits' });
    writeFileSync(join(ws.path, 'flagged'), 'committed');
    writeFileSync(join(ws.path, 'ignored'), 'committed');
    git(ws.path, ['add', 'flagged', 'ignored']);
    git(ws.path, ['commit', '-qm', 'track both files']);
    git(ws.path, ['update-index', '--assume-unchanged', 'flagged']);
    writeFileSync(join(ws.path, 'flagged'), 'changed on disk');
    assert.equal(git(ws.path, ['status', '--porcelain']), '');
    await archiveWorktree(repo, ws, 'hidden-edits');
    assert.equal(git(repo, ['show', 'refs/lucid/archived/hidden-edits:flagged']), 'changed on disk');

    const ignored = await ensureWorkspace(repo, 'osm', { baseDir, workerId: 'hidden-edits' });
    writeFileSync(join(repo, '.git', 'info', 'exclude'), '/ignored\n');
    assert.equal(git(ignored.path, ['status', '--porcelain']), '');
    await archiveWorktree(repo, ignored, 'hidden-edits');
    assert.equal(git(repo, ['ls-tree', '--name-only', 'refs/lucid/archived/hidden-edits', 'ignored']), '');
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(baseDir, { recursive: true, force: true }); }
});

test('a turn\'s change counts leave out what was already uncommitted when it started', () => {
  const before = new Map<string, [number, number]>([['dirty.ts', [3, 1]], ['same.ts', [2, 2]]]);
  const after = new Map<string, [number, number]>([['dirty.ts', [5, 1]], ['same.ts', [2, 2]], ['new.ts', [10, 0]]]);
  assert.deepEqual(turnChangeCounts(before, after), { added: 12, removed: 0, files: ['dirty.ts', 'new.ts'] });
  assert.equal(turnChangeCounts(before, before), undefined);
});
