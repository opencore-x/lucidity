import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { createPerfMeter } from './perfMeter';
import type { ThinkingOrbProps } from '../components/native/thinking-orb/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function setup(t: TestContext, initial: ThinkingOrbProps = {}, foreground = true) {
  let clock = 0;
  let sequence = 0;
  let commits = 0;
  let drawings = 0;
  const frames = new Map<number, () => void>();
  const listeners = new Set<(state: string) => void>();
  const meter = createPerfMeter(() => clock);
  const opts = {};
  const draw = () => {};
  const appState = {
    currentState: foreground ? 'active' : 'background',
    addEventListener: (_event: string, listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };
  const mocks: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    'react-native': { AppState: appState, useColorScheme: () => 'dark' },
    'react-native-reanimated': {
      useSharedValue(value: unknown) {
        return React.useState(() => ({ value, set(next: unknown) { this.value = next; } }))[0];
      },
    },
    '@shopify/react-native-skia': {
      Canvas: 'Canvas', Picture: 'Picture',
      Skia: {
        XYWHRect: () => ({}),
        PictureRecorder: () => ({
          beginRecording: () => ({}),
          finishRecordingAsPicture: () => ({ frame: ++drawings }),
        }),
      },
    },
    '@/lib/perfMeter': { perf: meter },
    './engine/registry': { MODE_DRAWS: { orbits: draw } },
    './presets': { resolvePreset: () => ({ mode: 'orbits', speed: 1, opts }) },
    './skiaCtx': { SkiaCtx2D: class {} },
  };
  const source = readFileSync(new URL('../components/native/thinking-orb/ThinkingOrb.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {} as { ThinkingOrb: React.ComponentType<ThinkingOrbProps> };
  runInNewContext(output, {
    exports,
    require: (name: string) => {
      assert.ok(name in mocks, `Unexpected dependency: ${name}`);
      return mocks[name];
    },
    performance: { now: () => clock },
    Date,
    requestAnimationFrame: (callback: () => void) => {
      frames.set(++sequence, callback);
      return sequence;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  });
  const render = (props: ThinkingOrbProps) => React.createElement(
    React.Profiler,
    { id: 'orb', onRender: () => { commits++; } },
    React.createElement(exports.ThinkingOrb, props),
  );
  let root!: ReactTestRenderer;
  await act(async () => { root = create(render(initial)); });
  t.after(async () => { await act(async () => root.unmount()); });
  return {
    commits: () => commits,
    drawings: () => drawings,
    pending: () => frames.size,
    listeners: () => listeners.size,
    meter,
    picture: () => {
      const picture = root.root.findByType('Picture' as React.ElementType).props.picture;
      return picture?.value ?? picture;
    },
    update: async (props: ThinkingOrbProps) => {
      await act(async () => root.update(render(props)));
    },
    frame: async () => {
      clock += 1000 / 60;
      const pending = [...frames.values()];
      frames.clear();
      await act(async () => { pending.forEach((callback) => callback()); });
    },
    state: async (state: string) => {
      appState.currentState = state;
      await act(async () => { listeners.forEach((listener) => listener(state)); });
    },
    unmount: async () => { await act(async () => root.unmount()); },
  };
}

test('600 animated frames reach the canvas without additional React commits', async (t) => {
  const orb = await setup(t);
  const initialCommits = orb.commits();
  const initialDrawings = orb.drawings();
  const initialPicture = orb.picture();
  for (let i = 0; i < 600; i++) await orb.frame();
  assert.equal(orb.drawings() - initialDrawings, 600);
  assert.notEqual(orb.picture(), initialPicture, 'the canvas still receives new pictures');
  assert.equal(orb.commits() - initialCommits, 0, 'animation must not reconcile the React tree');
  assert.equal(orb.pending(), 1, 'only one animation loop is scheduled');
  assert.equal(orb.meter.read().timers['orb.record.ms'].count, orb.drawings());
});

test('inactive and backgrounded apps stop drawing, resume once, and clean up on unmount', async (t) => {
  const orb = await setup(t);
  await orb.frame();
  const before = orb.drawings();
  await orb.state('inactive');
  assert.equal(orb.pending(), 0);
  await orb.frame();
  await orb.state('background');
  await orb.frame();
  assert.equal(orb.drawings(), before);
  await orb.state('active');
  await orb.state('active');
  assert.equal(orb.pending(), 1);
  await orb.frame();
  assert.equal(orb.drawings(), before + 1);
  await orb.unmount();
  assert.equal(orb.pending(), 0);
  assert.equal(orb.listeners(), 0);
});

test('a background mount waits for foreground; pause and appearance changes retain a still', async (t) => {
  const orb = await setup(t, {}, false);
  assert.equal(orb.pending(), 0);
  await orb.state('active');
  await orb.frame();
  await orb.update({ paused: true });
  const still = orb.picture();
  const count = orb.drawings();
  assert.equal(orb.pending(), 0);
  await orb.state('background');
  await orb.state('active');
  await orb.frame();
  assert.equal(orb.drawings(), count);
  await orb.update({ paused: true, theme: 'light', size: 20 });
  assert.notEqual(orb.picture(), still, 'paused theme and size changes update the still');
  await orb.update({ speed: 2 });
  assert.equal(orb.pending(), 1);
});
