import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createGoalNotes } from './notes.js';
test('note links survive rename, refuse stale edits and never overwrite a changed draft', () => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-goal-notes-'));
  try {
    writeFileSync(join(root, 'Launch.md'), '# Launch\nOctober copy.');
    const vault = createGoalNotes(root)!;
    const note = vault.list().notes[0]!;
    vault.link(note);
    renameSync(join(root, 'Launch.md'), join(root, 'Renamed.md'));
    assert.equal(vault.read(note.id).path, 'Renamed.md');
    assert.match(vault.read(note.id).content, /October copy/);
    assert.throws(() => vault.link(note));
    const id = randomUUID();
    vault.saveDraft(id, '# Draft');
    vault.saveDraft(id, '# Draft');
    writeFileSync(join(root, `Goals/Draft-${id}.md`), '# My edits');
    assert.throws(() => vault.saveDraft(id, '# Draft'));
    assert.equal(
      readFileSync(join(root, `Goals/Draft-${id}.md`), 'utf8'),
      '# My edits',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
