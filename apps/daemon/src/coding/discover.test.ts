import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { discoverRepos, listAllowlist } from './discover.js';

/** Make `<dir>/.git` so the dir looks like a repo. */
function gitRepo(dir: string): void {
  mkdirSync(join(dir, '.git'), { recursive: true });
}

test('discoverRepos: finds repos at depth 1 and depth 2, ids are <root>/<relpath>', () => {
  const root = mkdtempSync(join(tmpdir(), 'roots-'));
  const prefix = basename(root);
  try {
    gitRepo(join(root, 'lucidity')); // depth 1 repo
    mkdirSync(join(root, 'org'), { recursive: true }); // non-repo container…
    gitRepo(join(root, 'org', 'api')); // …with a depth-2 repo
    mkdirSync(join(root, 'notarepo'), { recursive: true }); // plain dir, ignored
    gitRepo(join(root, 'node_modules', 'pkg')); // must be skipped

    const ids = discoverRepos([root]).map((r) => r.id).sort();
    assert.deepEqual(ids, [`${prefix}/lucidity`, `${prefix}/org/api`]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('discoverRepos: missing root is skipped, not fatal', () => {
  assert.deepEqual(discoverRepos(['/no/such/dir/xyz']), []);
});

test('listAllowlist: explicit repos override discovered ids', () => {
  const root = mkdtempSync(join(tmpdir(), 'roots-'));
  const prefix = basename(root);
  try {
    gitRepo(join(root, 'lucidity'));
    const merged = listAllowlist({
      repoRoots: [root],
      repos: [{ id: `${prefix}/lucidity`, path: '/custom/override' }],
    });
    const entry = merged.find((r) => r.id === `${prefix}/lucidity`);
    assert.equal(entry?.path, '/custom/override', 'explicit entry wins on id clash');
    assert.equal(merged.length, 1, 'no duplicate id');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
