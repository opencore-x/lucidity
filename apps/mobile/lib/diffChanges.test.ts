import test from 'node:test';
import assert from 'node:assert/strict';
import { changesOf, compactDiff, compactDiffs, type DiffChanges } from './diffChanges';

type Message = { id: string; text: string; diff?: string; changes?: DiffChanges };

const diff = [
  'diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,2 +1,3 @@',
  ' same', '-old', '+new', '+more',
  'diff --git a/b.md b/b.md', '--- a/b.md', '+++ b/b.md', '@@ -1 +0,0 @@', '-gone',
].join('\n');

test('a diff is reduced to its counts and file names', () => {
  assert.deepEqual(changesOf(diff), { added: 2, removed: 2, files: ['src/a.ts', 'b.md'] });
});

test('compacting drops the diff text, keeps the coding marker, and leaves other messages alone', () => {
  const coding = compactDiff<Message>({ id: 'l-1', text: 'done', diff });
  assert.equal(coding.diff, '');
  assert.deepEqual(coding.changes, { added: 2, removed: 2, files: ['src/a.ts', 'b.md'] });
  const plain: Message = { id: 'l-2', text: 'hello' };
  assert.equal(compactDiff(plain), plain);
  const already: Message = { id: 'l-3', text: '', diff: '', changes: { added: 1, removed: 0, files: ['x'] } };
  assert.equal(compactDiff(already), already);
  const untouched = [plain, already];
  assert.equal(compactDiffs(untouched), untouched, 'nothing to do returns the same list');
  assert.equal(compactDiffs([plain, { id: 'l-4', text: '', diff }])[1]!.diff, '');
});
