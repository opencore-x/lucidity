import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function setup(t: TestContext, initial = { scope: 'account/mac/main' as string | null, available: true }) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = new Set<(state: string) => void>();
  const appState = { currentState: 'active', addEventListener: (_event: string, callback: (state: string) => void) => {
    listeners.add(callback); return { remove: () => listeners.delete(callback) };
  } };
  const exports = {} as { useConversationRefresh: typeof import('./useConversationRefresh').useConversationRefresh };
  runInNewContext(ts.transpileModule(readFileSync(new URL('./useConversationRefresh.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, setTimeout, clearTimeout, require: (name: string) => {
    if (name === 'react') return React;
    if (name === 'react-native') return { AppState: appState };
    throw new Error(name);
  } });
  const requests: { scope: string | null; finish: () => void; fail: () => void }[] = [];
  let status!: ReturnType<typeof exports.useConversationRefresh>;
  let props = initial;
  function Probe(value: typeof props) {
    status = exports.useConversationRefresh(value.scope, value.available, () => new Promise<void>((resolve, reject) => {
      requests.push({ scope: value.scope, finish: resolve, fail: () => reject(new Error('Lost connection')) });
    }));
    return null;
  }
  let root!: ReactTestRenderer;
  await act(async () => { root = create(React.createElement(Probe, props)); });
  t.after(async () => { await act(async () => root.unmount()); });
  return {
    requests,
    status: () => status,
    retry: async () => { await act(async () => status.retry()); },
    tick: async (ms: number) => { await act(async () => t.mock.timers.tick(ms)); },
    finish: async (index = requests.length - 1) => { await act(async () => requests[index]!.finish()); },
    fail: async () => { await act(async () => requests.at(-1)!.fail()); },
    update: async (patch: Partial<typeof props>) => {
      props = { ...props, ...patch };
      await act(async () => root.update(React.createElement(Probe, props)));
    },
    state: async (value: string) => {
      appState.currentState = value;
      await act(async () => { for (const listener of listeners) listener(value); });
    },
  };
}

test('opening, revisiting and foregrounding refresh cached history even on the same socket', async t => {
  const f = await setup(t);
  assert.equal(f.requests.length, 1);
  await f.finish();
  await f.state('background');
  await f.tick(60_000);
  assert.equal(f.requests.length, 1, 'do not poll a background phone');
  await f.state('active');
  assert.equal(f.requests.length, 2, 'a surviving socket still needs fresh history');
  await f.finish();
  await f.update({ scope: null });
  await f.tick(60_000);
  assert.equal(f.requests.length, 2, 'off-tab transcripts do not poll');
  await f.update({ scope: 'account/mac/main' });
  assert.equal(f.requests.length, 3);
});

test('the visible recovery indicator follows the current read and offers one immediate retry', async t => {
  const f = await setup(t);
  assert.equal(f.status().loading, true);
  await f.state('background');
  assert.equal(f.status().loading, false);
  await f.state('active');
  assert.equal(f.status().loading, true);
  await f.update({ scope: 'account/mac/worker' });
  await f.finish(0);
  assert.equal(f.status().loading, true, 'an obsolete head cannot clear the new indicator');
  await f.fail();
  assert.equal(f.status().loading, false);
  await f.retry();
  await f.retry();
  assert.equal(f.requests.length, 3, 'the manual retry shares the in-flight request');
  await f.finish();
  assert.equal(f.status().loading, false);
  await f.update({ available: false });
  await f.retry();
  assert.equal(f.requests.length, 3);
});

test('failed reads retry with capped backoff and reconnect immediately resumes them', async t => {
  const f = await setup(t, { scope: 'account/mac/worker', available: false });
  assert.equal(f.requests.length, 0, 'wait for hydration and the computer handshake');
  await f.update({ available: true });
  for (const delay of [3_000, 6_000, 12_000, 24_000, 30_000, 30_000]) {
    await f.fail();
    const count: number = f.requests.length;
    await f.tick(delay - 1);
    assert.equal(f.requests.length, count);
    await f.tick(1);
    assert.equal(f.requests.length, count + 1);
  }
  await f.fail();
  await f.update({ available: false });
  const count = f.requests.length;
  await f.tick(60_000);
  assert.equal(f.requests.length, count);
  await f.update({ available: true });
  assert.equal(f.requests.length, count + 1);
});

test('missed pushes repair periodically without overlapping reads or reacting to rerenders', async t => {
  const f = await setup(t);
  await f.tick(60_000);
  await f.update({});
  assert.equal(f.requests.length, 1);
  await f.finish();
  await f.state('active');
  await f.tick(30_000);
  assert.equal(f.requests.length, 2, 'redundant active events must not cancel the recovery timer');
  await f.state('background');
  await f.state('active');
  assert.equal(f.requests.length, 2, 'foreground does not overlap an in-flight read');
  await f.finish();
  await f.tick(0);
  assert.equal(f.requests.length, 3, 'returning during a read retains a new refresh');
});

test('switching computer or closing the view cancels retries from the previous scope', async t => {
  const f = await setup(t);
  await f.update({ scope: 'account/pc/main' });
  assert.deepEqual(f.requests.map(r => r.scope), ['account/mac/main', 'account/pc/main']);
  await f.finish(0);
  await f.update({ scope: null });
  await f.finish(1);
  await f.tick(60_000);
  await f.state('background');
  await f.state('active');
  assert.equal(f.requests.length, 2);
});
