import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorktree, diffWorktree, removeWorktree } from './worktree.js';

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
