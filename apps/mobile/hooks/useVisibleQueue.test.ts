import * as React from 'react';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { AskMessage } from './useLucidAsk';
import { useVisibleQueue } from './useVisibleQueue';
import { createSendingTurn, transcriptMessages } from '../lib/chat-transcript';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function turn(id: string, state: AskMessage['state']): AskMessage {
  return { id, role: 'lucid', text: '', state, requestId: id };
}

async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let visible: AskMessage[] = [];
  let transcript: AskMessage[] = [];
  let root!: ReactTestRenderer;
  function Probe({ messages }: { messages: AskMessage[] }) {
    visible = useVisibleQueue(messages);
    transcript = transcriptMessages(messages);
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
    chatIds: () => transcript.map((message) => message.id),
    update: async (...messages: AskMessage[]) => {
      await act(async () => root.update(React.createElement(Probe, { messages })));
    },
    tick: async (ms: number) => {
      await act(async () => t.mock.timers.tick(ms));
    },
  };
}

test('an idle send appears in chat immediately and never flashes the queue during slow startup', async (t) => {
  const queue = await setup(t);
  const prompt: AskMessage = { id: 'prompt', role: 'user', text: 'Fix it', images: [{ uri: 'file:///photo.jpg' }] };
  const first = createSendingTurn('first', 'request', []);
  await queue.update(prompt, first);
  assert.deepEqual(queue.ids(), []);
  assert.deepEqual(queue.chatIds(), ['prompt', 'first']);
  await queue.tick(1000);
  assert.deepEqual(queue.ids(), []);
  await queue.update(prompt, { ...first, state: 'queued', lastSeq: 1 });
  await queue.tick(60000);
  assert.deepEqual(queue.ids(), []);
  assert.deepEqual(queue.chatIds(), ['prompt', 'first']);
  await queue.update(prompt, { ...first, state: 'streaming', lastSeq: 2 });
  assert.deepEqual(queue.ids(), []);
  assert.deepEqual(queue.chatIds(), ['prompt', 'first']);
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

test('restored queues and held idle submissions remain visible without an active turn', async (t) => {
  const queue = await setup(t);
  await queue.update(turn('waiting', 'queued'));
  assert.deepEqual(queue.ids(), ['waiting']);
  const held = { ...createSendingTurn('held', 'held-request', []), state: 'queued' as const, blockedBy: 'uncertain' };
  await queue.update(held);
  assert.deepEqual(queue.ids(), ['held']);
  assert.deepEqual(queue.chatIds(), []);
  await queue.update(turn('waiting', 'error'));
  assert.deepEqual(queue.ids(), []);
  assert.deepEqual(queue.chatIds(), ['waiting']);
});

test('a notice that only delivers an agent reply stays hidden until something holds it', async (t) => {
  const queue = await setup(t);
  const id = '01900000-0000-7000-8000-000000000001';
  const message = `Another agent replied: "Review", request ${id}.`;
  const notice = { ...turn('notice', 'queued'), agentHandoff: { sender: 'Lucidity', message, continuationOf: id } };
  const nextAction = { ...turn('action', 'queued'), agentHandoff: { ...notice.agentHandoff, message: 'Merge it once it passes.' } };
  await queue.update(turn('active', 'streaming'), notice, nextAction);
  assert.deepEqual(queue.ids(), ['action']);
  await queue.update(turn('active', 'interrupted'), { ...notice, blockedBy: 'active' });
  assert.deepEqual(queue.ids(), ['notice']);
});

test('switching conversations never carries queue visibility into an idle submission', async (t) => {
  const queue = await setup(t);
  await queue.update(turn('previous', 'queued'));
  await queue.tick(200);
  await queue.update();
  const next = createSendingTurn('new', 'new-request', []);
  await queue.update(next);
  await queue.tick(1000);
  assert.deepEqual(queue.ids(), []);
  await queue.update(turn('new', 'streaming'));
  await queue.tick(1000);
  assert.deepEqual(queue.ids(), []);
});

test('a rapid follow-up queues behind the idle send before either starts', async (t) => {
  const queue = await setup(t);
  const first = createSendingTurn('first', 'first-request', []);
  const next = createSendingTurn('next', 'next-request', [first]);
  await queue.update(first, next);
  assert.deepEqual(queue.ids(), ['next']);
  assert.deepEqual(queue.chatIds(), ['first']);
  await queue.update({ ...first, state: 'done' }, { ...next, state: 'queued' });
  assert.deepEqual(queue.ids(), ['next']);
  await queue.update({ ...first, state: 'done' }, { ...next, state: 'streaming' });
  assert.deepEqual(queue.ids(), []);
  assert.deepEqual(queue.chatIds(), ['first', 'next']);
});
