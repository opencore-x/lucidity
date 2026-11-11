import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueuedMessages } from '../renderer/QueuedMessages';
import type { Workspace } from './protocol';

test('queued actions serialize before rerender, retain messages until confirmed and allow retry', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const workspace = { id: 'one', writable: true, canSteerQueued: true, canEditQueued: true, queuePaused: false,
    queue: [{ id: 'first', text: 'First follow-up' }, { id: 'second', text: 'Second follow-up' }] } as Workspace;
  const requests: string[] = [];
  let finish!: () => void;
  const onAction = async (action: string, id: string) => {
    requests.push(`${action}:${id}`);
    // The parent reports failures as a toast and resolves without changing the queue.
    await new Promise<void>(resolve => { finish = resolve; });
  };
  let renderer!: ReactTestRenderer;
  const buttons = (label: string) => renderer.root.findAllByType('button').filter(b => b.props['aria-label'] === label);
  try {
    await act(async () => { renderer = create(createElement(QueuedMessages, { workspace, onAction })); });
    const send = buttons('Send to current turn')[0].props.onClick;
    const removeOther = buttons('Remove queued message')[1].props.onClick;
    await act(async () => { send(); send(); removeOther(); });
    assert.deepEqual(requests, ['steerQueued:first'], 'same-tick repeat clicks cannot start another action');
    assert.ok(renderer.root.findAllByType('button').every(b => b.props.disabled));
    assert.equal(renderer.root.findByProps({ className: 'queue' }).props['aria-busy'], true);
    assert.equal(renderer.root.findAllByProps({ className: 'queue-message' }).length, 2);
    await act(async () => { finish(); });
    assert.equal(renderer.root.findAllByProps({ className: 'queue-message' }).length, 2, 'no optimistic removal on error');
    assert.ok(renderer.root.findAllByType('button').every(b => !b.props.disabled));
    await act(async () => { buttons('Send to current turn')[0].props.onClick(); });
    assert.deepEqual(requests, ['steerQueued:first', 'steerQueued:first']);
    await act(async () => {
      renderer.update(createElement(QueuedMessages, { workspace: { ...workspace, queue: workspace.queue.slice(1) }, onAction }));
      finish();
    });
    assert.equal(renderer.root.findAllByProps({ className: 'queue-message' }).length, 1);
    await act(async () => { buttons('Remove queued message')[0].props.onClick(); });
    assert.equal(requests.at(-1), 'dropQueued:second', 'the remaining row retains its own identity');
    await act(async () => { finish(); });
  } finally { await act(async () => renderer?.unmount()); }
});
