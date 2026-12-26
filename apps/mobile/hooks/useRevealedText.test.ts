import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useRevealedText } from './useRevealedText';
import { anchorSteering, transcriptMessages } from '../lib/chat-transcript';
import type { AskMessage } from './useLucidAsk';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

async function setup(t: TestContext, text: string, streaming = true) {
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  t.mock.method(
    globalThis,
    'requestAnimationFrame',
    (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    },
  );
  t.mock.method(globalThis, 'cancelAnimationFrame', (id: number) =>
    frames.delete(id),
  );
  let shown = '';
  function Probe(props: { text: string; streaming: boolean }) {
    shown = useRevealedText(props.text, props.streaming);
    return null;
  }
  let root!: ReactTestRenderer;
  await act(() => {
    root = create(React.createElement(Probe, { text, streaming }));
  });
  t.after(async () => {
    await act(() => root.unmount());
  });
  return {
    shown: () => shown,
    pending: () => frames.size,
    update: (text: string, streaming = true) =>
      act(() => {
        root.update(React.createElement(Probe, { text, streaming }));
      }),
    frame: () =>
      act(() => {
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach((callback) => callback(0));
      }),
    unmount: () => act(() => root.unmount()),
  };
}

// Node has no animation frame globals; each test replaces and restores these shims.
globalThis.requestAnimationFrame ??= () => 0;
globalThis.cancelAnimationFrame ??= () => {};

test('steering splits an already revealed reply without showing it again below the new input', async (t) => {
  const active: AskMessage = {
    id: 'reply',
    requestId: 'run',
    role: 'lucid',
    state: 'streaming',
    text: 'The earlier progress is much longer than the next reply.',
  };
  const probe = await setup(t, active.text);
  for (let i = 0; i < 40; i++) await probe.frame();
  assert.equal(probe.shown(), active.text);
  const correction = anchorSteering(
    { id: 'correction', role: 'user', text: 'No timer needed' },
    active,
  );
  const split = transcriptMessages([active, correction]);
  assert.equal(split[0]!.text, active.text);
  assert.equal(split.at(-1)!.id, active.id);
  await probe.update(split.at(-1)!.text);
  assert.equal(
    probe.shown(),
    '',
    'the existing bubble must hide its old animation immediately',
  );
  const continued = transcriptMessages([
    { ...active, text: active.text + 'Manual refresh.' },
    correction,
  ]);
  await probe.update(continued.at(-1)!.text);
  assert.equal(probe.shown(), '');
  await probe.frame();
  assert.ok(probe.shown().length > 0);
  assert.ok('Manual refresh.'.startsWith(probe.shown()));
  for (let i = 0; i < 20; i++) await probe.frame();
  assert.equal(probe.shown(), 'Manual refresh.');
  await probe.update('Fixed.', false);
  assert.equal(probe.shown(), 'Fixed.');
});

test('shorter and equal-length replacements restart while ordinary appended text keeps its progress', async (t) => {
  const probe = await setup(t, 'Earlier text');
  for (let i = 0; i < 20; i++) await probe.frame();
  await probe.update('Earlier text continues');
  assert.equal(probe.shown(), 'Earlier text');
  for (const replacement of ['Earlier', 'New', 'Now', '', 'Again']) {
    await probe.update(replacement);
    assert.equal(probe.shown(), '');
    for (let i = 0; i < 20; i++) await probe.frame();
    assert.equal(probe.shown(), replacement);
  }
  await probe.unmount();
  assert.equal(probe.pending(), 0);
});

test('history and interrupted replies show complete text without replaying the animation', async (t) => {
  const history = await setup(t, 'Saved answer', false);
  assert.equal(history.shown(), 'Saved answer');
  await history.update('Restored answer', false);
  assert.equal(history.shown(), 'Restored answer');
  await history.unmount();
  const active = await setup(t, 'Streaming answer');
  assert.equal(active.shown(), 'Streaming answer');
  await active.frame();
  await active.update('Streaming answer', false);
  assert.equal(active.shown(), 'Streaming answer');
  await active.frame();
  await active.update('Streaming answer resumed');
  for (let i = 0; i < 40; i++) await active.frame();
  assert.equal(active.shown(), 'Streaming answer resumed');
});
