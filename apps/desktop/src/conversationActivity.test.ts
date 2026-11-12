import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ConversationActivity } from '../renderer/ConversationActivity';

test('short waits stay silent; sustained waits appear and reset between workspaces and turns', async t => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let renderer!: ReactTestRenderer;
  const waiting = (key = 'main') => createElement(ConversationActivity, { key, text: 'Waiting for computer…' });
  try {
    await act(async () => { renderer = create(waiting()); });
    assert.equal(renderer.toJSON(), null);
    await act(async () => { t.mock.timers.tick(1_000); });
    assert.equal(renderer.toJSON(), null);
    await act(async () => { renderer.update(createElement(ConversationActivity, { key: 'main', text: 'Reading files…' })); });
    assert.equal(renderer.root.findByProps({ role: 'status' }).children.join(''), 'Reading files…');
    await act(async () => { t.mock.timers.tick(2_000); });
    assert.equal(renderer.root.findByProps({ role: 'status' }).children.join(''), 'Reading files…');
    await act(async () => { renderer.update(waiting()); });
    assert.equal(renderer.toJSON(), null, 'a new wait gets its own grace period');
    await act(async () => { t.mock.timers.tick(1_999); });
    assert.equal(renderer.toJSON(), null);
    await act(async () => { t.mock.timers.tick(1); });
    assert.equal(renderer.root.findByProps({ role: 'status' }).children.join(''), 'Waiting for computer…');
    await act(async () => { renderer.update(waiting('other-worktree')); });
    assert.equal(renderer.toJSON(), null, 'switching workspace does not inherit a visible notice');
    await act(async () => { renderer.unmount(); t.mock.timers.tick(2_000); });
  } finally { await act(async () => renderer?.unmount()); }
});
