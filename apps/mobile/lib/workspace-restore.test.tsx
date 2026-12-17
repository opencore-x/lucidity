import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useWorkspaceRestore } from '../hooks/useWorkspaceRestore';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function Indicator({ computer, load, show = true }: { computer?: string; load: () => Promise<void>; show?: boolean }) {
  const restoring = useWorkspaceRestore(computer, load, show);
  return <output>{restoring ? 'restoring' : 'idle'}</output>;
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const load = new Promise<void>((success, failure) => { resolve = success; reject = failure; });
  return { load: () => load, resolve, reject };
}

test('the workspace indicator skips fast reads and settles after a slow empty list or failed list', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let view!: ReactTestRenderer;
  const read = deferred();
  await act(async () => { view = create(<Indicator computer="mini" load={read.load} />); });
  t.after(() => act(() => view.unmount()));
  const state = () => view.root.findByType('output').children[0];
  assert.equal(state(), 'idle');
  await act(async () => read.resolve());
  await act(async () => t.mock.timers.tick(400));
  assert.equal(state(), 'idle');

  for (const settle of ['resolve', 'reject'] as const) {
    const delayed = deferred();
    await act(async () => view.update(<Indicator computer="mini" load={delayed.load} />));
    await act(async () => t.mock.timers.tick(249));
    assert.equal(state(), 'idle');
    await act(async () => t.mock.timers.tick(1));
    assert.equal(state(), 'restoring');
    await act(async () => settle === 'resolve' ? delayed.resolve() : delayed.reject(new Error('Offline')));
    assert.equal(state(), 'idle');
  }
});

test('disconnect clears the indicator and a previous computer cannot settle a newer restoration', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let view!: ReactTestRenderer;
  const mini = deferred(), macbook = deferred();
  await act(async () => { view = create(<Indicator computer="mini" load={mini.load} />); });
  t.after(() => act(() => view.unmount()));
  const state = () => view.root.findByType('output').children[0];
  await act(async () => t.mock.timers.tick(300));
  assert.equal(state(), 'restoring');
  await act(async () => view.update(<Indicator load={mini.load} />));
  assert.equal(state(), 'idle');
  await act(async () => view.update(<Indicator computer="macbook" load={macbook.load} />));
  await act(async () => t.mock.timers.tick(300));
  await act(async () => mini.resolve());
  assert.equal(state(), 'restoring');
  await act(async () => macbook.resolve());
  assert.equal(state(), 'idle');
});

test('other platforms still load workspaces without showing the indicator', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls: string[] = [];
  const read = deferred();
  const load = () => { calls.push('list'); return read.load(); };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(<Indicator computer="mini" load={load} show={false} />); });
  t.after(() => act(() => view.unmount()));
  await act(async () => t.mock.timers.tick(400));
  assert.deepEqual(calls, ['list']);
  assert.equal(view.root.findByType('output').children[0], 'idle');
});
