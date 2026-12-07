import test from 'node:test';
import assert from 'node:assert/strict';
import { DecisionSetSchema } from '@lucidity/shared';
import { LucidRoomClient } from './roomClient';
import { observeTurn } from './observedTurn';
import { workerRunMessages } from './workerHistory';

const set = DecisionSetSchema.parse({ id: '01900000-0000-7000-8000-0000000000cc', title: 'Cleanup',
  groups: [{ id: 'g', title: 'Built', choices: [{ id: 'keep', label: 'Keep' }], items: [{ id: 'a', title: 'A task' }] }] });
const requestId = '01990000-0000-7000-8000-000000000009';

test('a decision set reaches the live reply, saved history and another device, once', async (t) => {
  const sockets: { onopen?: () => void; onmessage?: (e: { data: string }) => void }[] = [];
  const client = new LucidRoomClient({
    url: 'ws://test/api/room?role=phone&device=this-one',
    getToken: async () => 'tok',
    socketFactory: () => {
      const socket: (typeof sockets)[number] & Record<'send' | 'close', () => void> = { send: () => {}, close: () => {} };
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  });
  t.after(() => client.close());
  await client.connect();
  const socket = sockets[0]!;
  const deliver = (frame: object) => socket.onmessage!({ data: JSON.stringify(frame) });
  socket.onopen!();
  deliver({
    type: 'presence', daemonConnected: true,
    computer: { id: 'c1', name: 'Mac', pairedAt: '2026-09-10T00:00:00.000Z', lastSeenAt: '2026-09-10T00:00:00.000Z' },
    runtime: { protocol: 1, features: ['turn-queue', 'code'], permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' },
      providers: { claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' } } },
  });
  const received: string[] = [];
  client.code('repo', 'review', { onDelta: () => {}, onDone: () => {}, onError: () => {}, onDecisions: (value) => void received.push(value.id) },
    undefined, 'in-place', 'main', undefined, undefined, undefined, undefined, requestId);
  deliver({ type: 'decisions', requestId, seq: 1, set: { id: 'nope' } });
  deliver({ type: 'decisions', requestId, seq: 2, set });
  assert.deepEqual(received, [set.id], 'only a well formed set is handed to the chat');

  const event = { type: 'decisions' as const, requestId, set };
  let observed = observeTurn([], event, 1);
  observed = observeTurn(observed, event, 2);
  assert.deepEqual(observed.at(-1)?.decisions, [set]);

  const messages = workerRunMessages({ requestId, prompt: 'Review these', terminated: true,
    frames: [{ ...event, seq: 1 }, { ...event, seq: 2 }, { type: 'done', requestId, text: 'Sent.', seq: 3 }] } as never);
  assert.deepEqual(messages.find((message) => message.role === 'lucid')?.decisions, [set]);

  const broken = workerRunMessages({ requestId, prompt: 'x', terminated: true,
    frames: [{ type: 'decisions', requestId, set: { id: 'nope' }, seq: 1 }] } as never);
  assert.equal(broken.find((message) => message.role === 'lucid')?.decisions, undefined);
});
