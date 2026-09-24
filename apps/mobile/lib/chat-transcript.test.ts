import test from 'node:test';
import assert from 'node:assert/strict';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { interruptTurn, transcriptMessages } from './chat-transcript.js';

const active: AskMessage[] = [
  { id: 'active-user', role: 'user', text: 'First request' },
  { id: 'active', role: 'lucid', text: 'Working', state: 'streaming', requestId: 'r1', lastSeq: 4 },
];
function pending(id: string, state: 'sending' | 'queued' = 'queued'): AskMessage[] {
  return [
    {
      id: `${id}-user`,
      role: 'user',
      text: `Request ${id}`,
      images: [{ uri: 'file:///photo.jpg' }],
    },
    { id, role: 'lucid', text: '', state, requestId: `request-${id}`, lastSeq: 1 },
  ];
}
function ids(messages: AskMessage[]): string[] {
  return transcriptMessages(messages).map((message) => message.id);
}

test('sending and queued pairs stay outside the transcript without losing saved input or receipts', () => {
  const messages = [...active, ...pending('next'), ...pending('sending', 'sending')];
  const snapshot = structuredClone(messages);
  assert.deepEqual(transcriptMessages(messages), active);
  assert.deepEqual(messages, snapshot);
  assert.equal(transcriptMessages(messages)[1], messages[1]);
});

test('starting a queued turn reveals its prompt once and leaves subsequent input in the queue', () => {
  const messages = [...active, ...pending('next'), ...pending('later')];
  const running = messages.map((message) =>
    message.id === 'next' ? { ...message, state: 'streaming' as const } : message
  );
  assert.deepEqual(ids(running), ['active-user', 'active', 'next-user', 'next']);
  assert.deepEqual(transcriptMessages(running)[2]?.images, [{ uri: 'file:///photo.jpg' }]);
  const completed = running.map((message) =>
    message.id === 'next' ? { ...message, state: 'done' as const, text: 'Finished' } : message
  );
  assert.deepEqual(ids(completed), ids(running));
});

test('a steering acknowledgement reveals the retained prompt while cancellation removes the pair', () => {
  const messages = [...active, ...pending('next')];
  const steered = messages.filter((message) => message.id !== 'next');
  assert.deepEqual(ids(steered), ['active-user', 'active', 'next-user']);
  const cancelled = messages.filter((message) => !message.id.startsWith('next'));
  assert.deepEqual(transcriptMessages(cancelled), active);
});

test('failed delivery reveals the prompt and error so it can be retried', () => {
  for (const state of ['error', 'incomplete'] as const) {
    const messages = pending('failed').map((message) =>
      message.role === 'lucid' ? { ...message, state, note: 'Could not deliver' } : message
    );
    assert.deepEqual(transcriptMessages(messages), messages);
  }
});

test('a long queue cannot displace the active response from the transcript window', () => {
  const messages = [...active, ...Array.from({ length: 50 }, (_, i) => pending(`q${i}`)).flat()];
  assert.deepEqual(transcriptMessages(messages).slice(-40), active);
});

test('reconnecting preserves pending visibility and recovery receipts', () => {
  const messages = [...active, ...pending('next'), ...pending('sending', 'sending')];
  const interrupted = messages.map((message) =>
    message.role === 'lucid' ? interruptTurn(message, 'Reconnecting') : message
  );
  assert.deepEqual(ids(interrupted), ['active-user', 'active']);
  assert.equal(interrupted[1]?.state, 'interrupted');
  assert.equal(interrupted[1]?.lastSeq, 4);
  assert.equal(interrupted[3]?.state, 'queued');
  assert.equal(interrupted[3]?.requestId, 'request-next');
  assert.equal(interrupted[3]?.lastSeq, 1);
  assert.equal(interrupted[5]?.state, 'sending');
});

test('notices, observed responses and unpaired user input remain in the transcript', () => {
  const messages: AskMessage[] = [
    { id: 'notice', role: 'notice', text: 'New session' },
    {
      id: 'observed',
      role: 'lucid',
      text: 'From another device',
      state: 'streaming',
      observed: true,
    },
    { id: 'user', role: 'user', text: 'Steered input' },
  ];
  assert.deepEqual(transcriptMessages(messages), messages);
  assert.deepEqual(transcriptMessages([]), []);
});
