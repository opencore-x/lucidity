import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentControls } from './agentControls.js';

test('permission replies are bound to the owning request and expire on abort', async () => {
  const controls = new AgentControls([]);
  const signal = new AbortController();
  const frames: any[] = [];
  const pending = controls.request(
    'request',
    { id: 'native', toolName: 'Shell', toolInput: {} },
    signal.signal,
    (frame) => frames.push(frame),
  );
  const id = frames[0].id;
  assert.throws(() => controls.approve('other', id, true), /expired/);
  signal.abort();
  assert.equal(await pending, false);
  assert.throws(() => controls.approve('request', id, true), /expired/);
  assert.equal(frames.at(-1).type, 'approval_resolved');
});

test('replayed control IDs execute once and cannot change their payload', async () => {
  const controls = new AgentControls([]);
  let applied = 0;
  const action = async () => {
    applied++;
  };
  const results = await Promise.all([
    controls.once('id', 'same', action),
    controls.once('id', 'same', action),
  ]);
  assert.equal(applied, 1);
  assert.ok(results.every((result) => result.accepted));
  assert.equal(
    (await controls.once('id', 'different', action)).accepted,
    false,
  );
});

test('coding approvals remain open for days until an explicit decision', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controls = new AgentControls([]);
  const frames: any[] = [];
  const pending = controls.request('long', { id: 'tool', toolName: 'Shell', toolInput: {} },
    undefined, frame => frames.push(frame), null);
  t.mock.timers.tick(3 * 24 * 60 * 60_000);
  assert.equal(frames.length, 1);
  controls.approve('long', frames[0].id, true);
  assert.equal(await pending, true);
});
