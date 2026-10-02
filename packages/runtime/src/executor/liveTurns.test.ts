import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTurns } from './liveTurns.js';

test('shutdown interrupts turns but waits for each owner to release its provider', async () => {
  const turns = new LiveTurns();
  const first = turns.open({ requestId: 'first', userPrompt: 'work' }, async () => {});
  const second = turns.open({ requestId: 'second', userPrompt: 'work' }, async () => {});
  let disposed = false;
  const disposing = turns.dispose().then(() => { disposed = true; });
  assert.ok(first.controller.signal.aborted);
  assert.ok(second.controller.signal.aborted);
  assert.throws(() => turns.open({ userPrompt: 'late' }, async () => {}), /shutting down/);
  first.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(disposed, false);
  second.close();
  await disposing;
  assert.equal(disposed, true);
  await turns.dispose();
});
