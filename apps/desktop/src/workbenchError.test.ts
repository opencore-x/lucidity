import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useWorkbenchError } from '../renderer/useWorkbenchError';
import type { ConnectionView } from './protocol';

test('ownership notices follow current control without hiding rejected actions or other failures', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const observing: ConnectionView = { auth: 'signed-in', connected: true,
    presence: { type: 'presence', daemonConnected: true, readOnly: true } };
  const controlling: ConnectionView = { ...observing, presence: { ...observing.presence!, readOnly: false } };
  const rejection = 'This device is observing. Choose Use here before controlling AI work.';
  let state!: ReturnType<typeof useWorkbenchError>;
  function View() { state = useWorkbenchError(); return createElement('div', { role: 'alert' }, state[0]); }
  let renderer!: ReactTestRenderer;
  const message = () => renderer.root.findByProps({ role: 'alert' }).children.join('');
  try {
    await act(async () => { renderer = create(createElement(View)); });
    await act(async () => { state[2](observing); state[1](rejection); });
    assert.equal(message(), rejection, 'a real observer still sees why the request was rejected');
    await act(async () => { state[2](observing); });
    assert.equal(message(), rejection, 'an ordinary presence refresh is not recovery');
    await act(async () => { state[2](controlling); });
    assert.equal(message(), '', 'claiming control removes the obsolete ownership instruction');

    await act(async () => { state[1](rejection); });
    assert.match(message(), /blocked.*try again/i, 'a late rejection is still reported as a failed request');
    assert.doesNotMatch(message(), /observing|Use here/);
    await act(async () => { state[2](controlling); });
    assert.match(message(), /try again/i, 'presence heartbeats must not erase an actionable failure');

    await act(async () => { state[2](observing); state[1]('Could not save the file.'); state[2](controlling); });
    assert.equal(message(), 'Could not save the file.', 'unrelated errors survive a control change');
    await act(async () => { state[2](observing); state[1]('Choose “Use on this device” before making changes.'); });
    await act(async () => { state[2]({ ...observing, connected: false, presence: null }); });
    assert.match(message(), /Use on this device/, 'disconnecting does not prove control was regained');
    await act(async () => { state[2](controlling); });
    assert.equal(message(), '');
    await act(async () => { state[1]('Other error'); state[1](''); });
    assert.equal(message(), '', 'manual dismissal still works');
  } finally { await act(async () => renderer?.unmount()); }
});

test('removed workspace notices disappear while unrelated failures stay visible', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  let state!: ReturnType<typeof useWorkbenchError>;
  function View() { state = useWorkbenchError(); return null; }
  let renderer!: ReactTestRenderer;
  const snapshot = (ids: string[]) => ({ workspaces: ids.map(id => ({ id })) }) as Parameters<typeof state[3]>[0];
  try {
    await act(async () => { renderer = create(createElement(View)); });
    await act(async () => { state[3](snapshot(['main', 'worker'])); state[1]('Worktree unavailable', 'worker'); });
    assert.equal(state[0], 'Worktree unavailable');
    await act(async () => { state[3](snapshot(['main'])); });
    assert.equal(state[0], '');
    await act(async () => { state[1]('Late worktree failure', 'worker'); });
    assert.equal(state[0], '', 'a late response cannot resurrect the removed workspace notice');
    await act(async () => { state[1]('Main refresh failed', 'main'); state[3](snapshot(['main'])); });
    assert.equal(state[0], 'Main refresh failed');
    await act(async () => { state[1]('File save failed'); state[3](snapshot([])); });
    assert.equal(state[0], 'File save failed', 'action failures are not background workspace notices');
  } finally { await act(async () => renderer?.unmount()); }
});
