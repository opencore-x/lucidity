import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Frame = { screenY: number; height: number };
const docked: Frame = { screenY: 500, height: 344 };
const hidden: Frame = { screenY: 844, height: 344 };

async function setup(t: TestContext, initial?: Frame) {
  let metrics = initial;
  let occluded = false;
  const listeners = new Map<
    string,
    Set<(event: { endCoordinates: Frame }) => void>
  >();
  const keyboard = {
    metrics: () => metrics,
    addListener(
      name: string,
      callback: (event: { endCoordinates: Frame }) => void,
    ) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(callback);
      return { remove: () => listeners.get(name)!.delete(callback) };
    },
  };
  const source = readFileSync(
    new URL('./useDockedKeyboard.ts', import.meta.url),
    'utf8',
  );
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports = {} as { useDockedKeyboard: (inset: number) => boolean };
  runInNewContext(output, {
    exports,
    require: (name: string) => {
      if (name === 'react') return React;
      assert.equal(name, 'react-native');
      return {
        Keyboard: keyboard,
        useWindowDimensions: () => ({ height: 844 }),
      };
    },
  });
  function Probe({ inset }: { inset: number }) {
    occluded = exports.useDockedKeyboard(inset);
    return null;
  }
  let root!: ReactTestRenderer;
  await act(() => {
    root = create(React.createElement(Probe, { inset: 44 }));
  });
  t.after(async () => {
    await act(() => root.unmount());
  });
  return {
    occluded: () => occluded,
    async emit(name: string, frame = hidden) {
      // React Native updates Keyboard.metrics only on didShow/didHide.
      if (name === 'keyboardDidShow') metrics = frame;
      if (name === 'keyboardDidHide') metrics = undefined;
      await act(() =>
        listeners
          .get(name)
          ?.forEach((callback) => callback({ endCoordinates: frame })),
      );
    },
    async unmount() {
      await act(() => root.unmount());
    },
    listenerCount: () =>
      [...listeners.values()].reduce((n, set) => n + set.size, 0),
  };
}

test('a conversation mounted during dismissal restores toolbar clearance when hiding finishes', async (t) => {
  // The previous field unmounted and willHide already fired. RN still caches its shown frame
  // until didHide, so the newly mounted conversation initially reads the old keyboard.
  const probe = await setup(t, docked);
  assert.equal(probe.occluded(), true);
  await probe.emit('keyboardDidHide');
  assert.equal(probe.occluded(), false);
});

test('a conversation mounted during presentation observes the completed keyboard', async (t) => {
  const probe = await setup(t);
  assert.equal(probe.occluded(), false);
  await probe.emit('keyboardDidShow', docked);
  assert.equal(probe.occluded(), true);
});

test('tracks animation frames without treating offscreen or floating keyboards as docked', async (t) => {
  const probe = await setup(t);
  await probe.emit('keyboardWillShow', docked);
  assert.equal(probe.occluded(), true);
  await probe.emit('keyboardWillHide');
  assert.equal(probe.occluded(), false);
  await probe.emit('keyboardWillShow', hidden);
  assert.equal(probe.occluded(), false);
  await probe.emit('keyboardWillChangeFrame', { screenY: 300, height: 200 });
  assert.equal(probe.occluded(), false);
  await probe.emit('keyboardWillChangeFrame', docked);
  assert.equal(probe.occluded(), true);
  await probe.emit('keyboardDidChangeFrame', hidden);
  assert.equal(probe.occluded(), false);
  await probe.unmount();
  assert.equal(probe.listenerCount(), 0);
});
