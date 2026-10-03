import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goalNoteId, withGoalNoteId } from './goalNotes.js';
const id = '01900000-0000-7000-8000-000000000001';
test('adding a note reference preserves existing metadata and body verbatim', () => {
  const content = '---\ntitle: Launch\ntags: [app, october]\n---\n# Ship it\n\n- Copy\n';
  const linked = withGoalNoteId(content, id);
  assert.equal(goalNoteId(linked), id);
  assert.equal(linked.replace(`lucidity_id: ${id}\n`, ''), content);
  assert.equal(withGoalNoteId(linked, id), linked);
  assert.equal(goalNoteId(linked.replace('# Ship it', '# Renamed')), id);
});
test('broken frontmatter and identity collisions are not silently rewritten', () => {
  assert.throws(() => withGoalNoteId('---\ntitle: broken', id));
  assert.throws(() => withGoalNoteId('---\nlucidity_id: broken\n---\nbody', id));
  assert.throws(() => withGoalNoteId(withGoalNoteId('body', id), '01900000-0000-7000-8000-000000000002'));
  assert.equal(goalNoteId('ordinary note'), null);
});
