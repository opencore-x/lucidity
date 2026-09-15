import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AttentionBoardEntrySchema,
  AttentionBoardSchema,
  AttentionResponseSchema,
} from './schemas/harness.js';
import { validatedCardSegments } from './cardStatement.js';

const board = {
  label: 'SHIPPING',
  taskId: 'task-1',
  text: 'Review the release today.',
  segments: [
    { symbol: 'arrow' },
    { text: 'Review the release', emphasis: true },
    { text: ' today.' },
  ],
};

test('styled cards survive both shared wire envelopes with plain text and task link intact', () => {
  const payload = { boards: [board], writtenAt: '2026-09-15T08:00:00.000Z' };
  assert.deepEqual(
    AttentionBoardSchema.parse({ type: 'attention_board', ...payload }).boards,
    [board],
  );
  assert.deepEqual(
    AttentionResponseSchema.parse({
      requestId: '019ea7c7-8446-75fa-b6fc-41c7e7cb7204',
      kind: 'attention',
      board: payload,
    }).board?.boards,
    [board],
  );
});

test('invalid, excessive, or mismatched styles fall back without losing the card', () => {
  for (const segments of [
    [{ text: 'Different text', emphasis: true }],
    [{ symbol: 'unsupported' }, { text: board.text }],
    [{ text: board.text, color: 'red' }],
    [{ text: board.text, emphasis: 'yes' }],
    [
      { symbol: 'clock' },
      { symbol: 'arrow' },
      { symbol: 'flag' },
      { text: board.text },
    ],
    Array.from({ length: 65 }, () => ({ text: 'a' })),
    null,
  ]) {
    assert.equal(validatedCardSegments(board.text, segments), undefined);
    assert.deepEqual(AttentionBoardEntrySchema.parse({ ...board, segments }), {
      label: board.label,
      text: board.text,
      taskId: board.taskId,
    });
  }
});

test('older plain cards stay plain', () => {
  assert.deepEqual(AttentionBoardEntrySchema.parse({ text: 'A clear day.' }), {
    text: 'A clear day.',
  });
});
