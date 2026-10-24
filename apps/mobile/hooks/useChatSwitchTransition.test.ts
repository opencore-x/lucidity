import * as React from 'react';
import assert from 'node:assert/strict';
import test from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useChatSwitchTransition } from './useChatSwitchTransition';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

test('paints the veil before mounting, and waits for native layout to reveal the chat', async (t) => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  const originalRequest = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback: FrameRequestCallback) => {
    frames.set(++nextId, callback);
    return nextId;
  };
  globalThis.cancelAnimationFrame = (id: number | null | undefined) => {
    if (id != null) frames.delete(id);
  };
  t.after(() => {
    globalThis.requestAnimationFrame = originalRequest;
    globalThis.cancelAnimationFrame = originalCancel;
  });
  const nextFrame = () =>
    act(() => {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(0));
    });
  let state!: ReturnType<typeof useChatSwitchTransition>;
  let mounts = 0;
  function Transcript() {
    React.useEffect(() => {
      mounts++;
    }, []);
    return null;
  }
  function Boundary() {
    state = useChatSwitchTransition();
    return state.mountTranscript ? React.createElement(Transcript) : null;
  }
  let root!: ReactTestRenderer;
  await act(() => {
    root = create(React.createElement(Boundary, { key: 'repo-a' }));
  });
  t.after(async () => {
    await act(() => root.unmount());
  });
  assert.equal(mounts, 0);
  await nextFrame();
  assert.equal(mounts, 0);
  await nextFrame();
  assert.equal(mounts, 1);
  assert.equal(state.ready, false);
  await act(() => state.onReady());
  assert.equal(state.ready, true);

  await act(() => {
    root.update(React.createElement(Boundary, { key: 'worktree-b' }));
  });
  assert.equal(state.ready, false);
  await nextFrame();
  // Switching again before the second frame must cancel the abandoned transcript.
  await act(() => {
    root.update(React.createElement(Boundary, { key: 'repo-c' }));
  });
  assert.equal(frames.size, 1);
  await nextFrame();
  assert.equal(mounts, 1);
  await nextFrame();
  assert.equal(mounts, 2);
  assert.equal(state.ready, false);
  await act(() => state.onReady());
  assert.equal(state.ready, true);

  await act(() => {
    root.update(React.createElement(Boundary, { key: 'repo-d' }));
  });
  await act(() => root.unmount());
  assert.equal(frames.size, 0);
});
