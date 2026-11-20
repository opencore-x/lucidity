import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { NotificationHealth } from '../renderer/NotificationHealth';
import { WorkbenchNotices } from './workbenchNotices';
import type { ConnectionView } from './protocol';

const online = (computer: string): ConnectionView => ({ auth: 'signed-in', account: { id: 'account', name: '', email: '' }, connected: true,
  presence: { type: 'presence', daemonConnected: true, readOnly: false, computer: { id: computer, name: 'Mac', pairedAt: '', lastSeenAt: '' } } });

test('a mounted health panel clears its displayed and copied snapshot when the computer changes', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const store = new WorkbenchNotices(() => 1000);
  store.connection(online('first'));
  store.report('Computer update in progress; new work is paused');
  let renderer!: ReactTestRenderer, finishCopy!: () => void;
  const copied: string[] = [];
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: {
    writeText(text: string) { copied.push(text); return new Promise<void>(resolve => { finishCopy = resolve; }); },
  } } });
  const button = (label: string) => renderer.root.findAllByType('button').find(node => node.props.children === label)!;
  const report = () => JSON.parse(renderer.root.findByType('textarea').props.value);
  const status = () => renderer.root.findByProps({ role: 'status' }).props.children;
  try {
    await act(async () => { renderer = create(createElement(NotificationHealth, { diagnostics: store.diagnostics })); });
    assert.equal(report().incidents.length, 1);
    await act(async () => button('Copy report').props.onClick());
    assert.equal(JSON.parse(copied[0]).incidents.length, 1);
    // Keep the component mounted and the diagnostics object unchanged, even the clock is unchanged.
    await act(async () => store.connection(online('second')));
    assert.equal(store.diagnostics.report().incidents.length, 0);
    assert.equal(report().incidents.length, 0, 'the mounted textarea must discard the previous computer');
    await act(async () => finishCopy());
    assert.match(status(), /^0 incidents/, 'an old clipboard completion cannot restore stale status');
    await act(async () => button('Copy report').props.onClick());
    assert.equal(JSON.parse(copied[1]).incidents.length, 0, 'copy uses the reset snapshot without a manual refresh');
    await act(async () => finishCopy());
    assert.equal(status(), 'Report copied.');
    store.report('New computer action failed');
    await act(async () => button('Refresh report').props.onClick());
    assert.equal(report().incidents.length, 1);
    assert.equal(report().incidents[0].type, 'action');
    await act(async () => button('Clear report').props.onClick());
    assert.equal(report().incidents.length, 0);
    assert.equal(status(), 'Report cleared.');
  } finally {
    await act(async () => renderer?.unmount());
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
