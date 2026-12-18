import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTurns } from './liveTurns.js';

test('a turn without a deadline survives days of silence and remains steerable and cancellable', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turns = new LiveTurns();
  const messages: string[] = [];
  const turn = turns.open({ requestId: 'long', userPrompt: 'work', timeoutMs: null }, async (text) => { messages.push(text); });
  try {
    // Beyond Node's maximum timer delay too: unlimited must not be a huge setTimeout.
    t.mock.timers.tick(30 * 24 * 60 * 60_000);
    turn.check();
    assert.equal(turn.controller.signal.aborted, false);
    await turns.steer('long', 'Keep going');
    assert.deepEqual(messages, ['Keep going']);
    assert.equal(turns.interrupt('long'), true);
    assert.throws(() => turn.check(), { name: 'AbortError' });
  } finally { turn.close(); }
  assert.equal(turns.interrupt('long'), false);
});

test('default and explicit deadlines still stop bounded jobs', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turns = new LiveTurns();
  const defaultTurn = turns.open({ userPrompt: 'work' }, async () => {});
  const bounded = turns.open({ userPrompt: 'work', timeoutMs: 500 }, async () => {});
  try {
    t.mock.timers.tick(500);
    assert.throws(() => bounded.check(), /turn timed out/);
    defaultTurn.check();
    t.mock.timers.tick(120_000 - 500);
    assert.throws(() => defaultTurn.check(), /turn timed out/);
  } finally { defaultTurn.close(); bounded.close(); }
});

test('an external stop still interrupts a turn without a deadline', () => {
  const turns = new LiveTurns();
  const stop = new AbortController();
  const turn = turns.open({ userPrompt: 'work', timeoutMs: null, signal: stop.signal }, async () => {});
  try {
    stop.abort();
    assert.throws(() => turn.check(), { name: 'AbortError' });
  } finally { turn.close(); }
});

test('shutdown interrupts turns but waits for each owner to release its provider', async () => {
  const turns = new LiveTurns();
  const first = turns.open({ requestId: 'first', userPrompt: 'work', timeoutMs: null }, async () => {});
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

for (const finish of ['ready', 'abort', 'close'] as const) test(`starting corrections wait for provider readiness and settle on ${finish}`, async () => {
  const turns = new LiveTurns();
  const received: string[] = [];
  const turn = turns.open({ requestId: 'starting', userPrompt: 'work' }, async text => { received.push(text); }, { waitForReady: true });
  assert.equal(turns.state('starting'), 'starting');
  let settled = false;
  const correction = turns.steer('starting', 'Keep the original design');
  void correction.then(() => { settled = true; }, () => { settled = true; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    assert.deepEqual(received, []);
    if (finish === 'ready') turn.ready();
    else if (finish === 'abort') turns.interrupt('starting');
    else turn.close();
    if (finish === 'ready') {
      await correction;
      assert.equal(turns.state('starting'), 'active');
      assert.deepEqual(received, ['Keep the original design']);
    } else {
      await assert.rejects(correction, { name: 'AbortError' });
      assert.equal(turns.state('starting'), finish === 'abort' ? 'stopped' : 'not_running');
      assert.deepEqual(received, []);
    }
  } finally { turn.close(); }
  assert.equal(turns.state('starting'), 'not_running');
});

test('a separate message cannot steer into a Fast turn even before readiness', async () => {
  const turns = new LiveTurns();
  const turn = turns.open({ requestId: 'fast', userPrompt: 'go', fastMode: { provider: 'codex', model: 'a' } },
    async () => assert.fail('unexpected steer'), { waitForReady: true });
  try {
    await assert.rejects(turns.steer('fast', 'more'), /Fast turn/);
    turn.ready();
    await assert.rejects(turns.steer('fast', 'more'), /Fast turn/);
    assert.ok(turns.interrupt('fast'));
  } finally { turn.close(); }
});
