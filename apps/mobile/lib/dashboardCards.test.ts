import test from 'node:test';
import assert from 'node:assert/strict';
import type { AttentionBoardEntry, Task } from '@lucidity/shared';
import { attentionCardStatement, todayCardStatement } from './dashboardCards';

const end = new Date(2026, 8, 16);
const task = (dueDate: Date | null, status = 'pending') => ({ dueDate, status }) as Task;

test('cached cards use AI styling when valid and keep readable text after a format change', () => {
  const board = {
    text: 'Review the release today.',
    segments: [
      { symbol: 'arrow' as const },
      { text: 'Review the release', emphasis: true },
      { text: ' today.' },
    ],
  };
  assert.deepEqual(attentionCardStatement(board), board);
  assert.equal(attentionCardStatement({ text: board.text }), board.text);
  assert.equal(
    attentionCardStatement({
      ...board,
      segments: [{ symbol: 'future-icon' }, { text: board.text }],
    } as unknown as AttentionBoardEntry),
    board.text
  );
});

test('Today card uses local midnight boundaries and excludes completed or undated tasks', () => {
  const tasks = [
    task(new Date(2026, 8, 14, 23, 59)),
    task(new Date(2026, 8, 15)),
    task(new Date(2026, 8, 15, 23, 59, 59)),
    task(end),
    task(new Date(2026, 8, 17)),
    task(null),
    task(new Date('invalid')),
    task(new Date(2026, 8, 14), 'completed'),
  ];
  assert.equal(todayCardStatement(tasks, end).text, 'You have 2 tasks due today and 1 overdue.');
});

test('an overdue-only day never reads as clear', () => {
  const overdue = task(new Date(2026, 8, 14));
  assert.equal(todayCardStatement([overdue], end).text, 'You have 1 overdue task to catch up on.');
  assert.equal(
    todayCardStatement([overdue, overdue], end).text,
    'You have 2 overdue tasks to catch up on.'
  );
});

test('one due task and an empty day read naturally', () => {
  assert.equal(
    todayCardStatement([task(new Date(2026, 8, 15))], end).text,
    'You have 1 task due today.'
  );
  assert.equal(todayCardStatement([], end).text, 'Nothing due today. A little breathing room.');
});
