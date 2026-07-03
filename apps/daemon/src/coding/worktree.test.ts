import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createWorktree, diffWorktree, commitWorktree, removeWorktree } from './worktree.js';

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

test('worktree lifecycle: create → diff includes new file → remove cleans up', async () => {
  const repo = initRepo();
  try {
    const wt = await createWorktree(repo, 'lucid/test');
    assert.ok(existsSync(wt.path), 'worktree dir exists');
    assert.equal(wt.branch, 'lucid/test');

    writeFileSync(join(wt.path, 'new.txt'), 'hello\n'); // a new (untracked) file
    const diff = await diffWorktree(wt);
    assert.ok(diff.includes('new.txt'), 'diff names the new file');
    assert.ok(diff.includes('hello'), 'diff includes the added content');

    await removeWorktree(repo, wt);
    assert.ok(!existsSync(wt.path), 'worktree dir removed');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('session continuity: re-attaching the branch carries a prior turn\'s commit forward', async () => {
  const repo = initRepo();
  try {
    // Turn 1: fresh session branch, create + commit a file, tear down the worktree.
    const t1 = await createWorktree(repo, 'lucid/osm');
    writeFileSync(join(t1.path, 'turn1.txt'), 'from turn 1\n');
    await diffWorktree(t1); // stages
    assert.equal(await commitWorktree(t1, 'turn 1'), true);
    await removeWorktree(repo, t1, { keepBranch: true });
    assert.ok(!existsSync(t1.path), 'turn 1 worktree removed');

    // Turn 2: re-attach the SAME branch — turn 1's committed file must be present.
    const t2 = await createWorktree(repo, 'lucid/osm', { existing: true });
    assert.equal(t2.branch, 'lucid/osm');
    assert.equal(readFileSync(join(t2.path, 'turn1.txt'), 'utf8'), 'from turn 1\n');
    await removeWorktree(repo, t2, { keepBranch: true });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('fresh session (existing:false) resets the branch to HEAD even if it already exists', async () => {
  const repo = initRepo();
  try {
    const t1 = await createWorktree(repo, 'lucid/osm');
    writeFileSync(join(t1.path, 'stale.txt'), 'old session\n');
    await diffWorktree(t1);
    await commitWorktree(t1, 'stale');
    await removeWorktree(repo, t1, { keepBranch: true });

    // A new session (no resume) must not inherit the old branch's commits.
    const t2 = await createWorktree(repo, 'lucid/osm');
    assert.ok(!existsSync(join(t2.path, 'stale.txt')), 'fresh branch reset to HEAD, no stale file');
    await removeWorktree(repo, t2, { keepBranch: true });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
