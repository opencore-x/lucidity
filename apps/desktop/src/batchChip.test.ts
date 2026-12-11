import test from 'node:test';
import assert from 'node:assert/strict';
import { batchChipLabel } from '../renderer/BatchChip';
import type { QueuedPrompt } from './protocol';

const queue = (count: number) => Array.from({ length: count }, (_, index) => ({ id: String(index), text: 'Edit' }) as QueuedPrompt);
test('the batch chip shows only while batch mode is on, with the queued count', () => {
  assert.equal(batchChipLabel({ batch: { on: true, mode: 'auto' }, queue: queue(2) }), 'Batch mode on · 2 queued');
  assert.equal(batchChipLabel({ batch: { on: true, mode: 'on' }, queue: [] }), 'Batch mode on · 0 queued');
  assert.equal(batchChipLabel({ batch: { on: false, mode: 'off' }, queue: queue(3) }), undefined);
  assert.equal(batchChipLabel({ queue: queue(3) }), undefined);
});
