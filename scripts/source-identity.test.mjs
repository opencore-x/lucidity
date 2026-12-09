import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { describeSourceChange, sourceSnapshot } from './source-identity.mjs';

function repository(run) {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-source-identity-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, stdio: 'pipe' });
  try {
    git('init', '-q', '-b', 'dev');
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/a.ts'), 'a\n');
    writeFileSync(join(root, 'src/b.ts'), 'b\n');
    git('add', '.');
    git('commit', '-qm', 'start');
    return run({ root, git, write: (path, text) => writeFileSync(join(root, path), text) });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('an untouched tree reports no change, clean or dirty', () => repository(({ root, write }) => {
  assert.equal(describeSourceChange(sourceSnapshot(root), sourceSnapshot(root)), undefined);
  write('src/a.ts', 'edited\n');
  assert.equal(describeSourceChange(sourceSnapshot(root), sourceSnapshot(root)), undefined);
}));

test('the report keeps the commit, tree and dirty flag it always had', () => repository(({ root, write }) => {
  const clean = sourceSnapshot(root);
  assert.deepEqual([clean.commit.length, clean.tree.length, clean.dirty], [40, 40, false]);
  write('src/a.ts', 'edited\n');
  assert.equal(sourceSnapshot(root).dirty, true);
}));

test('a file edited while the tree was clean is named', () => repository(({ root, write }) => {
  const before = sourceSnapshot(root);
  write('src/b.ts', 'changed during the build\n');
  const message = describeSourceChange(before, sourceSnapshot(root));
  assert.match(message, /^Source changed during packaging \(src\/b\.ts was edited\); rebuild before distributing$/);
}));

test('a file edited again in an already dirty tree is named, and untouched dirty files are not', () => repository(({ root, write }) => {
  write('src/a.ts', 'first\n');
  const before = sourceSnapshot(root);
  write('src/b.ts', 'second\n');
  write('src/a.ts', 'first\n');
  assert.match(describeSourceChange(before, sourceSnapshot(root)), /\(src\/b\.ts was edited\)/);
  write('src/a.ts', 'third\n');
  const message = describeSourceChange(before, sourceSnapshot(root));
  assert.match(message, /src\/a\.ts was edited again/);
}));

test('new files and files restored to the commit are named', () => repository(({ root, git, write }) => {
  write('src/a.ts', 'dirty\n');
  const before = sourceSnapshot(root);
  write('src/new.ts', 'new\n');
  git('checkout', '--', 'src/a.ts');
  const message = describeSourceChange(before, sourceSnapshot(root));
  assert.match(message, /src\/a\.ts went back to the committed version/);
  assert.match(message, /src\/new\.ts was created/);
}));

test('a commit made during packaging says HEAD moved', () => repository(({ root, git, write }) => {
  const before = sourceSnapshot(root);
  write('src/a.ts', 'committed\n');
  git('commit', '-qam', 'during the build');
  const message = describeSourceChange(before, sourceSnapshot(root));
  assert.match(message, new RegExp(`HEAD moved from ${before.commit.slice(0, 8)} to ${sourceSnapshot(root).commit.slice(0, 8)}`));
}));

test('a long list of changes is cut short', () => repository(({ root, write }) => {
  const before = sourceSnapshot(root);
  for (let n = 0; n < 12; n++) write(`src/f${n}.ts`, `${n}\n`);
  assert.match(describeSourceChange(before, sourceSnapshot(root)), /and 4 more/);
}));
