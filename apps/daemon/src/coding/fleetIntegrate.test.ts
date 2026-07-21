import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureWorkspace, sessionWorktreePath } from './worktree.js';
import { integrateWorkers } from './fleetIntegrate.js';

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

function tmpBase(): string {
  return mkdtempSync(join(tmpdir(), 'lucid-wtbase-'));
}

/** Create a worker worktree, write + commit some work on its fleet/<repo>/<id> branch. */
async function worker(repo: string, repoId: string, baseDir: string, workerId: string, file: string, content: string) {
  const ws = await ensureWorkspace(repo, repoId, { fresh: true, baseDir, workerId });
  writeFileSync(join(ws.path, file), content);
  git(ws.path, ['add', '-A']);
  git(ws.path, ['commit', '-qm', `${workerId} work`]);
  return ws;
}

test('integrateWorkers: disjoint workers all merge cleanly onto lucid/<repo>', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    await worker(repo, 'osm', baseDir, 'w1', 'a.txt', 'from w1\n');
    await worker(repo, 'osm', baseDir, 'w2', 'b.txt', 'from w2\n');

    const merged: string[] = [];
    const result = await integrateWorkers(
      repo,
      'osm',
      [
        { workerId: 'w2', mergeOrder: 2 },
        { workerId: 'w1', mergeOrder: 1 },
      ],
      { baseDir, onMerged: (id) => merged.push(id) },
    );

    assert.equal(result.branch, 'lucid/osm');
    assert.deepEqual(result.merged, ['w1', 'w2'], 'merged in merge order, both clean');
    assert.equal(result.conflicts.length, 0);
    assert.deepEqual(merged, ['w1', 'w2'], 'onMerged fired in order');

    // Both workers' files are present on the integration branch.
    const intPath = sessionWorktreePath('osm', baseDir);
    assert.ok(existsSync(join(intPath, 'a.txt')) && existsSync(join(intPath, 'b.txt')));
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('integrateWorkers: a same-file collision conflicts the later worker, lands the earlier', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    // Both rewrite README.md differently — the classic overlap the conductor warns about.
    await worker(repo, 'osm', baseDir, 'w1', 'README.md', '# hi\nfrom w1\n');
    await worker(repo, 'osm', baseDir, 'w2', 'README.md', '# hi\nfrom w2\n');

    const conflicts: { workerId: string; paths: string[] }[] = [];
    const result = await integrateWorkers(
      repo,
      'osm',
      [
        { workerId: 'w1', mergeOrder: 1 },
        { workerId: 'w2', mergeOrder: 2 },
      ],
      { baseDir, onConflict: (c) => conflicts.push(c) },
    );

    assert.deepEqual(result.merged, ['w1'], 'the first worker landed');
    assert.equal(result.conflicts.length, 1, 'the second conflicted');
    assert.equal(result.conflicts[0]!.workerId, 'w2');
    assert.deepEqual(result.conflicts[0]!.paths, ['README.md']);
    assert.equal(conflicts.length, 1, 'onConflict fired');

    // After an aborted merge the integration branch is clean (not stuck mid-merge).
    const intPath = sessionWorktreePath('osm', baseDir);
    assert.equal(git(intPath, ['status', '--porcelain']).trim(), '', 'no lingering conflict markers');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});
