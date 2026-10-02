import test from 'node:test';
import assert from 'node:assert/strict';
import { publishDurably } from './durablePublish.js';
import type { TurnLogStore } from '../turnLog.js';

test('a failed append aborts owners and reports uncertainty only after they release', () => {
  const logs = { append() { throw new Error('database or disk is full'); } } as unknown as TurnLogStore;
  const owner = new AbortController(), sibling = new AbortController();
  const owners = new Map([['run', owner], ['sibling', sibling]]);
  const received: any[] = [];
  const send = (frame: unknown) => received.push(frame);
  assert.throws(() => publishDurably(logs, { type: 'delta', requestId: 'run', text: 'unsaved' }, owners, send), /full/);
  assert.equal(owner.signal.aborted, true);
  assert.equal(sibling.signal.aborted, true);
  assert.equal(received.length, 0);
  owners.delete('run');
  publishDurably(logs, { type: 'cancelled', requestId: 'run' }, owners, send);
  assert.equal(received[0].code, 'durability_fault');
  assert.equal(received[0].seq, undefined, 'does not invent a durable receipt');
});
