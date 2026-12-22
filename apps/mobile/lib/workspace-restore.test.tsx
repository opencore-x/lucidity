import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { RoomSnapshot } from './roomClient';
import { useWorkspaceRestore } from '../hooks/useWorkspaceRestore';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const source = ts.transpileModule(readFileSync(new URL('../components/native/roomDiag.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const diagnostics = {} as typeof import('../components/native/roomDiag');
const modules: Record<string, unknown> = {
  react: React,
  'react/jsx-runtime': jsx,
  'react-native': { View: 'View', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator' },
  '@/lib/perfMeter': {},
  '@/lib/roomClient': {},
};
new Function('exports', 'require', source)(diagnostics, (name: string) => {
  assert.ok(name in modules, `Unexpected module ${name}`);
  return modules[name];
});
const { DiagDot, GREEN, AMBER, RED } = diagnostics;
const healthy = { status: 'open', daemonConnected: true, lastTurnDropped: false } as RoomSnapshot;
const healthySnapshot = () => healthy;
const noop = () => {};

function Indicator({ computer, load, getSnapshot = healthySnapshot, onPress = noop }: {
  computer?: string;
  load: () => Promise<void>;
  getSnapshot?: () => RoomSnapshot;
  onPress?: () => void;
}) {
  const restoring = useWorkspaceRestore(computer, load);
  return <DiagDot getSnapshot={getSnapshot} onPress={onPress} restoringWorkspaces={restoring} />;
}

function button(view: ReactTestRenderer) {
  return view.root.find(node => String(node.type) === 'Pressable');
}

function state(view: ReactTestRenderer) {
  const indicator = button(view).children[0];
  assert.ok(indicator && typeof indicator !== 'string');
  return String(indicator.type) === 'ActivityIndicator' ? 'restoring' : indicator.props.style.backgroundColor;
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const load = new Promise<void>((success, failure) => { resolve = success; reject = failure; });
  return { load: () => load, resolve, reject };
}

test('the diagnostics button keeps its size and tap action through fast, slow and failed restores', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let view!: ReactTestRenderer;
  const read = deferred();
  let opened = 0;
  const onPress = () => { opened += 1; };
  await act(async () => { view = create(<Indicator computer="mini" load={read.load} onPress={onPress} />); });
  t.after(() => act(() => view.unmount()));
  const initialStyle = button(view).props.style;
  assert.equal(state(view), GREEN);
  await act(async () => read.resolve());
  await act(async () => t.mock.timers.tick(400));
  assert.equal(state(view), GREEN);

  for (const settle of ['resolve', 'reject'] as const) {
    const delayed = deferred();
    await act(async () => view.update(<Indicator computer="mini" load={delayed.load} onPress={onPress} />));
    await act(async () => t.mock.timers.tick(249));
    assert.equal(state(view), GREEN);
    await act(async () => t.mock.timers.tick(1));
    assert.equal(state(view), 'restoring');
    assert.deepEqual(button(view).props.style, initialStyle);
    assert.equal(button(view).props.accessibilityRole, 'button');
    assert.match(button(view).props.accessibilityLabel, /restoring workspaces/);
    assert.equal(button(view).props['aria-busy'], true);
    await act(() => button(view).props.onPress());
    await act(async () => settle === 'resolve' ? delayed.resolve() : delayed.reject(new Error('Offline')));
    assert.equal(state(view), GREEN);
    assert.equal(button(view).props['aria-busy'], false);
  }
  assert.equal(opened, 2);
});

test('disconnect clears the indicator and a previous computer cannot settle a newer restoration', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let view!: ReactTestRenderer;
  const mini = deferred(), macbook = deferred();
  await act(async () => { view = create(<Indicator computer="mini" load={mini.load} />); });
  t.after(() => act(() => view.unmount()));
  await act(async () => t.mock.timers.tick(300));
  assert.equal(state(view), 'restoring');
  await act(async () => view.update(<Indicator computer="macbook" load={macbook.load} />));
  assert.equal(state(view), GREEN);
  await act(async () => t.mock.timers.tick(300));
  await act(async () => mini.resolve());
  assert.equal(state(view), 'restoring');
  await act(async () => view.update(<Indicator load={mini.load} />));
  assert.equal(state(view), GREEN);
  await act(async () => macbook.resolve());
  assert.equal(state(view), GREEN);
});

test('connection warnings take priority and clearing them reveals the still-active restore', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const read = deferred();
  let view!: ReactTestRenderer;
  let snap: RoomSnapshot = { ...healthy, lastTurnDropped: true };
  const getSnapshot = () => snap;
  await act(async () => { view = create(<Indicator computer="mini" load={read.load} getSnapshot={getSnapshot} />); });
  t.after(() => act(() => view.unmount()));
  await act(async () => t.mock.timers.tick(250));
  assert.equal(state(view), AMBER);
  snap = { ...healthy, yielded: 'rejected' };
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(state(view), AMBER);
  snap = { ...healthy, status: 'closed' };
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(state(view), RED);
  snap = healthy;
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(state(view), 'restoring');
  await act(async () => read.resolve());
  assert.equal(state(view), GREEN);
});
