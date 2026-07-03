import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveRepo, isPathInside } from './repos.js';

test('resolveRepo resolves an allowlisted git repo and rejects everything else', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-repo-'));
  mkdirSync(join(dir, '.git'), { recursive: true }); // looks like a git repo
  const bare = mkdtempSync(join(tmpdir(), 'lucid-bare-')); // no .git
  try {
    const r = resolveRepo('demo', [{ id: 'demo', path: dir }]);
    assert.ok(r);
    assert.equal(r.id, 'demo');
    assert.equal(r.root, dir);

    assert.equal(resolveRepo('nope', [{ id: 'demo', path: dir }]), null); // not allowlisted
    assert.equal(resolveRepo('bare', [{ id: 'bare', path: bare }]), null); // allowlisted but not a git repo
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(bare, { recursive: true, force: true });
  }
});

test('isPathInside guards against escapes', () => {
  assert.equal(isPathInside('/a/b', '/a/b/c'), true);
  assert.equal(isPathInside('/a/b', '/a/b'), true);
  assert.equal(isPathInside('/a/b', '/a/bc'), false); // sibling with a shared prefix
  assert.equal(isPathInside('/a/b', '/a'), false);
  assert.equal(isPathInside('/a/b', '/a/b/../../etc'), false);
});
