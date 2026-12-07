import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { editNote, noteRevision, readNote, writeNote } from './index.js';

function withVault(fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-notes-'));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const content = (root: string, path = 'a.md') =>
  readFileSync(join(root, path), 'utf8');

test('a write or edit based on an old revision is rejected and changes nothing', () => {
  withVault((root) => {
    writeNote(root, 'a.md', 'one\n');
    const seen = readNote(root, 'a.md').revision;
    assert.equal(seen, noteRevision('one\n'));
    writeFileSync(join(root, 'a.md'), 'one\nfrom another device\n');

    const stale = { expectedRevision: seen };
    for (const attempt of [
      () => writeNote(root, 'a.md', 'mine', 'overwrite', stale),
      () => writeNote(root, 'a.md', 'mine', 'append', stale),
      () => editNote(root, 'a.md', 'one', 'two', false, stale),
    ])
      assert.throws(attempt, /changed since that revision/);
    assert.equal(content(root), 'one\nfrom another device\n');
    assert.deepEqual(readdirSync(root), ['a.md']);

    const current = readNote(root, 'a.md').revision;
    const written = editNote(root, 'a.md', 'one', 'two', false, {
      expectedRevision: current,
    });
    assert.equal(written.revision, readNote(root, 'a.md').revision);
    writeNote(root, 'a.md', 'chained', 'overwrite', {
      expectedRevision: written.revision,
    });
    assert.equal(content(root), 'chained');

    // Callers that pass no revision behave as before.
    writeNote(root, 'a.md', 'unguarded', 'overwrite');
    assert.equal(content(root), 'unguarded');

    rmSync(join(root, 'a.md'));
    assert.throws(
      () => writeNote(root, 'a.md', 'back', 'append', stale),
      /no longer exists/,
    );
    assert.equal(existsSync(join(root, 'a.md')), false);
  });
});
