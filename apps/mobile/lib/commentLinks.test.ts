import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comment, Task } from '@lucidity/shared';
import { commentMarkup, commentsWithAnchor } from './commentLinks';
import { useSheetStore } from '../stores/sheetStore';

const comment = (id: string, minute: number): Comment => ({
  id,
  taskId: 'task',
  userId: 'author',
  content: '@bob and @carol, `@bob`',
  source: 'user',
  authorKind: 'human',
  createdAt: new Date(2026, 9, 24, 9, minute),
  updatedAt: new Date(),
  mentions: [{ userId: 'bob', handle: 'bob' }],
});
test('only resolved mentions become links, and code remains unchanged', () => {
  assert.equal(
    commentMarkup(comment('one', 1)),
    '[@bob](lucidity://profile/bob) and @carol, `@bob`',
  );
});
test('an older anchor is inserted in chronological order and refreshed without duplicate rows', () => {
  const old = comment('old', 1),
    recent = comment('recent', 5);
  assert.deepEqual(
    commentsWithAnchor([recent], old).map((row) => row.id),
    ['old', 'recent'],
  );
  assert.deepEqual(
    commentsWithAnchor([old, recent], { ...old, content: 'Updated' }).map(
      (row) => row.content,
    ),
    ['Updated', recent.content],
  );
});
test('comment links reset task navigation and cannot leak into the next ordinary task opening', () => {
  const first = { id: 'first' } as Task,
    next = { id: 'next' } as Task;
  const state = useSheetStore.getState;
  state().openSheet(first, undefined, 'comment');
  assert.deepEqual(state().commentFocus, {
    taskId: 'first',
    commentId: 'comment',
  });
  state().drillDown(next);
  assert.equal(state().commentFocus?.taskId, 'first');
  state().openSheet(next);
  assert.equal(state().commentFocus, null);
  assert.deepEqual(state().taskStack, [next]);
  state().openSheet(first, undefined, 'comment');
  state().closeSheet();
  state().onDismissed();
  assert.equal(state().commentFocus, null);
  state().resetState();
});
