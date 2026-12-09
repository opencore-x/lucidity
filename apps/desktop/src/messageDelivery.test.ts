import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MessageDelivery } from '../renderer/MessageDelivery';
import { NOTICE_DELAY_MS } from '../renderer/HeldNotice';

const text = (renderer: ReactTestRenderer) => renderer.root.findAllByProps({ className: 'inline-notice-text' }).map(node => node.children.join(''));

test('a plain send names the computer only after it has taken a few seconds', async t => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let renderer!: ReactTestRenderer;
  const delivery = { id: 'one', label: 'Sending to Mac mini…', retryable: false, transient: true };
  try {
    await act(async () => { renderer = create(createElement(MessageDelivery, { delivery, onRetry() {}, onRemove() {} })); });
    assert.deepEqual(text(renderer), []);
    await act(async () => { t.mock.timers.tick(NOTICE_DELAY_MS - 1); });
    assert.deepEqual(text(renderer), []);
    await act(async () => { t.mock.timers.tick(1); });
    assert.deepEqual(text(renderer), ['Sending to Mac mini…']);
  } finally { await act(async () => renderer?.unmount()); }
});

test('waiting and failed deliveries show at once with their actions', async t => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls: string[] = [];
  let renderer!: ReactTestRenderer;
  const render = (delivery: Parameters<typeof MessageDelivery>[0]['delivery']) =>
    createElement(MessageDelivery, { delivery, onRetry: () => void calls.push('retry'), onRemove: () => void calls.push('remove') });
  try {
    await act(async () => { renderer = create(render({ id: 'one', label: 'Waiting for Mac mini to reconnect', retryable: false, removable: true })); });
    assert.deepEqual(text(renderer), ['Waiting for Mac mini to reconnect']);
    assert.equal(renderer.root.findAllByType('button').length, 1);
    await act(async () => { renderer.update(render({ id: 'one', label: 'This message could not be sent.', retryable: true })); });
    assert.deepEqual(text(renderer), ['This message could not be sent.']);
    const [retry, remove] = renderer.root.findAllByType('button');
    await act(async () => { retry.props.onClick(); remove.props.onClick(); });
    assert.deepEqual(calls, ['retry', 'remove']);
  } finally { await act(async () => renderer?.unmount()); }
});
