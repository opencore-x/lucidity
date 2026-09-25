import * as React from 'react';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { AskMessage } from './useLucidAsk';
import { useVisibleQueue } from './useVisibleQueue';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function turn(id: string, state: AskMessage['state']): AskMessage {
  return { id, role: 'lucid', text: '', state, requestId: id };
}

async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let visible: AskMessage[] = [];
  let root!: ReactTestRenderer;
  function Probe({ messages }: { messages: AskMessage[] }) {
    visible = useVisibleQueue(messages);
    return null;
  }
  await act(async () => {
    root = create(React.createElement(Probe, { messages: [] }));
  });
  t.after(async () => {
    await act(async () => root.unmount());
  });
  return {
    ids: () => visible.map((message) => message.id),
    update: async (...messages: AskMessage[]) => {
      await act(async () => root.update(React.createElement(Probe, { messages })));
    },
    tick: async (ms: number) => {
      await act(async () => t.mock.timers.tick(ms));
    },
  };
}

test('an idle send can be acknowledged and start without ever flashing the queue', async (t) => {
  const queue = await setup(t);
  await queue.update(turn('first', 'sending'));
  assert.deepEqual(queue.ids(), []);
  await queue.tick(80);
  await queue.update(turn('first', 'queued'));
  assert.deepEqual(queue.ids(), []);
  await queue.tick(80);
  await queue.update(turn('first', 'streaming'));
  await queue.tick(1000);
  assert.deepEqual(queue.ids(), []);
});

test('actual follow-ups appear immediately and remain visible when the preceding turn ends', async (t) => {
  const queue = await setup(t);
  await queue.update(turn('active', 'streaming'), turn('next', 'sending'));
  assert.deepEqual(queue.ids(), ['next']);
  await queue.update(turn('active', 'interrupted'), turn('next', 'queued'));
  assert.deepEqual(queue.ids(), ['next']);
  await queue.update(turn('active', 'done'), turn('next', 'queued'));
  assert.deepEqual(queue.ids(), ['next']);
  await queue.update(turn('active', 'done'), turn('next', 'streaming'));
  assert.deepEqual(queue.ids(), []);
});

test('a sustained wait appears even without a visible active turn, without delaying receipt or errors', async (t) => {
  const queue = await setup(t);
  await queue.update(turn('waiting', 'sending'));
  await queue.tick(200);
  await queue.update({ ...turn('waiting', 'queued'), lastSeq: 1 });
  await queue.tick(100);
  assert.deepEqual(queue.ids(), ['waiting']);
  await queue.update(turn('waiting', 'error'));
  assert.deepEqual(queue.ids(), []);
});

test('switching conversations clears pending reveal timers and never flashes the previous queue', async (t) => {
  const queue = await setup(t);
  await queue.update(turn('previous', 'queued'));
  await queue.tick(200);
  await queue.update();
  await queue.update(turn('new', 'sending'));
  await queue.tick(100);
  assert.deepEqual(queue.ids(), []);
  await queue.update(turn('new', 'streaming'));
  await queue.tick(1000);
  assert.deepEqual(queue.ids(), []);
});
