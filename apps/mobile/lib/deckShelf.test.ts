import assert from 'node:assert/strict';
import test from 'node:test';
import { shelfAnchorOffset, shelfGeometry } from '../components/native/deck/deckLayout';

for (const [name, width, height] of [
  ['large iPad landscape', 1376, 820],
  ['tablet landscape', 1194, 620],
  ['tablet portrait', 834, 980],
  ['desktop window', 1920, 900],
] as const) {
  test(`${name}: two portrait shelves, with reachable final column`, () => {
    const g = shelfGeometry(width, height, 1, 9);
    assert.equal(g.rows, 2);
    assert.equal(g.columns, 5);
    assert.equal(g.cardHeight, Math.round((g.cardWidth * 4) / 3));
    assert.ok(g.cardWidth >= 280);
    assert.equal(g.height, g.cardHeight * 2 + 16);
    assert.equal(g.contentWidth, Math.max(width, g.columns * g.stride + 16));
    const lastCardRight = 16 + 4 * g.stride + g.cardWidth;
    assert.ok(g.contentWidth - lastCardRight >= 16);
  });
}

test('short windows and larger text use one row without compressing card content', () => {
  assert.equal(shelfGeometry(1000, 450, 1, 8).rows, 1);
  const enlarged = shelfGeometry(1000, 850, 1.6, 8);
  assert.equal(enlarged.rows, 1);
  assert.ok(enlarged.cardWidth >= 360);
});

test('a small collection never creates a negative scroll offset', () => {
  const g = shelfGeometry(1376, 820, 1, 1);
  assert.equal(g.contentWidth, 1376);
  assert.equal(shelfAnchorOffset(['a'], 'a', g), 0);
  assert.equal(shelfAnchorOffset([], undefined, shelfGeometry(1376, 820, 1, 0)), 0);
});

test('reordering and changing row count preserve the anchored card', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const twoRows = shelfGeometry(700, 820, 1, ids.length);
  assert.equal(shelfAnchorOffset(ids, 'c', twoRows), twoRows.stride);
  const reordered = ['e', 'f', 'a', 'b', 'c', 'd', 'g', 'h', 'i', 'j'];
  assert.equal(shelfAnchorOffset(reordered, 'c', twoRows), 2 * twoRows.stride);
  const oneRow = shelfGeometry(700, 450, 1, ids.length);
  assert.equal(shelfAnchorOffset(ids, 'c', oneRow), 2 * oneRow.stride);
});

test('removal falls back to the first card, and final offsets clamp after resize', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const g = shelfGeometry(1000, 820, 1, ids.length);
  assert.equal(shelfAnchorOffset(ids, 'removed', g), 0);
  assert.equal(shelfAnchorOffset(ids, 'e', g), g.contentWidth - g.width);
});
