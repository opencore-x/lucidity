import assert from 'node:assert/strict';
import test from 'node:test';
import { wrapLayout } from './wrap-layout';

const chips = (widths: number[]) => widths.map((width) => ({ width, height: 22 }));

test('keeps whole project, identifier, status and due chips in reading order', () => {
  assert.deepEqual(wrapLayout(chips([110, 64, 100, 84]), 320, 8, 6), {
    positions: [
      { x: 0, y: 0 },
      { x: 118, y: 0 },
      { x: 190, y: 0 },
      { x: 0, y: 28 },
    ],
    height: 50,
  });
});

test('an exact fit stays on one line; a narrower container wraps', () => {
  assert.equal(wrapLayout(chips([110, 64]), 182, 8, 6).height, 22);
  assert.equal(wrapLayout(chips([110, 64]), 181, 8, 6).height, 50);
  assert.equal(wrapLayout(chips([110, 64]), 400, 8, 6).height, 22);
});

test('a full-width project chip gets its own line without an empty leading line', () => {
  assert.deepEqual(wrapLayout(chips([320, 64, 84]), 320, 8, 6), {
    positions: [
      { x: 0, y: 0 },
      { x: 0, y: 28 },
      { x: 72, y: 28 },
    ],
    height: 50,
  });
});

test('larger text and avatar heights leave enough room before the next line', () => {
  assert.deepEqual(
    wrapLayout(
      [
        { width: 120, height: 22 },
        { width: 90, height: 30 },
        { width: 80, height: 26 },
      ],
      220,
      8,
      6
    ),
    {
      positions: [
        { x: 0, y: 0 },
        { x: 128, y: 0 },
        { x: 0, y: 36 },
      ],
      height: 62,
    }
  );
});

test('absent project chips consume no space or gaps', () => {
  assert.deepEqual(wrapLayout([{ width: 0, height: 0 }, ...chips([64, 84])], 200, 8, 6), {
    positions: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 72, y: 0 },
    ],
    height: 22,
  });
  assert.deepEqual(wrapLayout([], 200, 8, 6), { positions: [], height: 0 });
});
