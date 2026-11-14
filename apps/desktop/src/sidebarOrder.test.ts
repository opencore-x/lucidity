import assert from 'node:assert/strict';
import test from 'node:test';
import { moveItem, orderedIds } from '../renderer/useSidebarReorder';

test('saved sidebar order survives snapshot sorting, removed items and new arrivals', () => {
  assert.deepEqual(orderedIds(['new', 'main', 'b', 'a'], ['a', 'gone', 'b', 'main']), ['a', 'b', 'main', 'new']);
  assert.deepEqual(orderedIds(['main', 'b', 'a']), ['main', 'b', 'a']);
});

test('move relative to either edge without losing items or accepting another group', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(moveItem(ids, 'a', 'c', true), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveItem(ids, 'd', 'b', false), ['a', 'd', 'b', 'c']);
  assert.deepEqual(moveItem(ids, 'b', 'c', false), ids);
  assert.equal(moveItem(ids, 'other-repo', 'c', false), ids);
  assert.equal(moveItem(ids, 'a', 'removed', true), ids);
  assert.equal(moveItem(ids, 'a', 'a', true), ids);
  assert.deepEqual(ids, ['a', 'b', 'c', 'd']);
});
