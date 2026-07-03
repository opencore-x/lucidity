import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureSessionWorktree, diffWorktree, commitWorktree, removeWorktree } from './worktree.js';

function initRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-repo-'));
  const git = (args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git(['init', '-q']);
  git(['config', 'user.email', 'a@b.c']);
  git(['config', 'user.name', 'test']);
  writeFileSync(join(dir, 'README.md'), '# hi\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'init']);
  return dir;
}

/** A throwaway worktree-base dir so tests never touch ~/.lucidity/worktrees. */
function tmpBase(): string {
  return mkdtempSync(join(tmpdir(), 'lucid-wtbase-'));
}

test('session worktree: create → diff includes new file → stable path across calls', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const wt = await ensureSessionWorktree(repo, 'osm', { fresh: true, baseDir });
    assert.ok(existsSync(wt.path), 'worktree dir exists');
    assert.equal(wt.branch, 'lucid/osm');

    writeFileSync(join(wt.path, 'new.txt'), 'hello\n'); // a new (untracked) file
    const diff = await diffWorktree(wt);
    assert.ok(diff.includes('new.txt'), 'diff names the new file');
    assert.ok(diff.includes('hello'), 'diff includes the added content');

    // A resumed turn returns the SAME path (constant cwd → --resume can resolve).
    const again = await ensureSessionWorktree(repo, 'osm', { baseDir });
    assert.equal(again.path, wt.path, 'resumed turn reuses the stable worktree path');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('session continuity: a resumed turn sees the prior turn\'s committed file at the same path', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    // Turn 1: fresh session, create + commit a file.
    const t1 = await ensureSessionWorktree(repo, 'osm', { fresh: true, baseDir });
    writeFileSync(join(t1.path, 'turn1.txt'), 'from turn 1\n');
    await diffWorktree(t1); // stages
    assert.equal(await commitWorktree(t1, 'turn 1'), true);

    // Turn 2: resume (not fresh) — same path, turn 1's committed file present.
    const t2 = await ensureSessionWorktree(repo, 'osm', { baseDir });
    assert.equal(t2.path, t1.path, 'same stable path');
    assert.equal(readFileSync(join(t2.path, 'turn1.txt'), 'utf8'), 'from turn 1\n');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('fresh session resets the worktree to HEAD even if a prior session left commits', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const t1 = await ensureSessionWorktree(repo, 'osm', { fresh: true, baseDir });
    writeFileSync(join(t1.path, 'stale.txt'), 'old session\n');
    await diffWorktree(t1);
    await commitWorktree(t1, 'stale');

    // A new session (fresh) must not inherit the old session's commits.
    const t2 = await ensureSessionWorktree(repo, 'osm', { fresh: true, baseDir });
    assert.equal(t2.path, t1.path, 'same stable path');
    assert.ok(!existsSync(join(t2.path, 'stale.txt')), 'fresh session reset to HEAD, no stale file');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('removeWorktree tears down the dir and (by default) the branch', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const wt = await ensureSessionWorktree(repo, 'osm', { fresh: true, baseDir });
    await removeWorktree(repo, wt);
    assert.ok(!existsSync(wt.path), 'worktree dir removed');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});
