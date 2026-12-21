import test from 'node:test';
import assert from 'node:assert/strict';
import { OutboxRejected, OutboxRunner, outboxRows, trackDelivery, type Attempt, type OutboxItem } from './outbox';
import { LucidRoomClient, type AskCallbacks } from './roomClient';

const item = (id: string, key = 'code:repo', patch: Partial<OutboxItem> = {}): OutboxItem => ({
  id,
  key,
  computerId: 'c1',
  text: id,
  createdAt: 0,
  ...patch,
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function host(initial: OutboxItem[]) {
  let items = initial;
  let now = 0;
  const attempts: string[] = [];
  const state = {
    ready: true,
    next: (_item: OutboxItem): Promise<Attempt> => Promise.resolve({ state: 'accepted' }),
  };
  const runner = new OutboxRunner(
    {
      items: () => items,
      add: (added) => void (items = [...items, added]),
      patch: (id, patch) => void (items = items.map((i) => (i.id === id ? { ...i, ...patch } : i))),
      remove: (id) => void (items = items.filter((i) => i.id !== id)),
      ready: () => (state.ready ? { ready: true } : { ready: false, note: 'Sends when Mac is back' }),
      attempt: (i) => (attempts.push(i.id), state.next(i)),
    },
    () => now
  );
  return { runner, state, attempts, items: () => items, advance: (ms: number) => void (now += ms) };
}

test('each conversation sends in order and only once the computer can take it', async (t) => {
  const f = host([item('a1'), item('a2'), item('b1', 'worker:w')]);
  t.after(() => f.runner.stop());
  f.state.ready = false;
  f.runner.kick();
  assert.deepEqual(f.attempts, []);
  assert.equal(f.items()[0]!.note, 'Sends when Mac is back');
  f.state.ready = true;
  f.runner.kick(true);
  assert.deepEqual(f.attempts, ['a1', 'b1']);
  await tick();
  await tick();
  assert.deepEqual(f.attempts, ['a1', 'b1', 'a2']);
  assert.deepEqual(f.items(), []);
});

test('a lost attempt stays queued and retries after a delay or a reconnect', async (t) => {
  const f = host([item('a1')]);
  t.after(() => f.runner.stop());
  f.state.next = async () => {
    throw new Error('Upload interrupted.');
  };
  f.runner.kick();
  await tick();
  assert.equal(f.items()[0]!.note, 'Upload interrupted.');
  assert.equal(f.items()[0]!.failed, false);
  f.runner.kick();
  assert.equal(f.attempts.length, 1, 'not hammered while delayed');
  f.advance(5_000);
  f.runner.kick();
  await tick();
  assert.equal(f.attempts.length, 2);
  f.state.next = async () => ({ state: 'accepted' });
  f.runner.kick(true);
  await tick();
  assert.deepEqual(f.items(), []);
});

test('a message that cannot be sent waits for the user and holds the ones behind it', async (t) => {
  const f = host([item('a1'), item('a2')]);
  t.after(() => f.runner.stop());
  f.state.next = async () => {
    throw new OutboxRejected('A photo is no longer on this phone.');
  };
  f.runner.kick();
  await tick();
  f.runner.kick(true);
  assert.deepEqual(f.attempts, ['a1']);
  assert.equal(f.items()[0]!.failed, true);
  f.state.next = async () => ({ state: 'accepted' });
  f.items()[0]!.failed = false;
  f.runner.kick();
  assert.deepEqual(f.attempts, ['a1', 'a1']);
});

test('a direct send starts after the save and is not picked up twice', async (t) => {
  const f = host([]);
  t.after(() => f.runner.stop());
  let dispatched = false;
  let settle!: (attempt: Attempt) => void;
  const pending = f.runner.submit(item('a1'), () => new Promise((resolve) => ((dispatched = true), (settle = resolve))));
  assert.equal(dispatched, false);
  await pending;
  assert.equal(dispatched, true);
  assert.equal(f.runner.holds('code:repo'), true);
  f.runner.kick();
  assert.deepEqual(f.attempts, []);
  settle({ state: 'accepted' });
  await tick();
  assert.deepEqual(f.items(), []);
});

test('queue rows skip a message that is already in the transcript', () => {
  const rows = outboxRows([item('a1', 'code:repo', { sent: {} }), item('a2')], {}, [
    { id: 'u', role: 'user', text: 'a2', requestId: 'a2' },
  ]);
  assert.deepEqual(rows.map((row) => row.requestId), ['a1', 'a1']);
  assert.deepEqual(rows[1]!.outbox, { failed: undefined, unconfirmed: true });
});

function callbacks() {
  const seen: string[] = [];
  const attempts: Attempt['state'][] = [];
  const cb: AskCallbacks = {
    onDelta: () => {},
    onDone: () => {},
    onError: (message) => void seen.push(`error ${message}`),
    onInterrupted: () => void seen.push('interrupted'),
  };
  return { seen, attempts, tracked: trackDelivery(cb, (attempt) => void attempts.push(attempt.state)) };
}

test('connection trouble before the computer answers never reaches the transcript', () => {
  for (const fail of [
    (cb: AskCallbacks) => cb.onError('Connection changed.', undefined, 'unsent'),
    (cb: AskCallbacks) => cb.onError('Not connected.', undefined, 'computer_offline'),
    (cb: AskCallbacks) => cb.onInterrupted!('The reply was interrupted.'),
  ]) {
    const f = callbacks();
    fail(f.tracked);
    fail(f.tracked);
    assert.deepEqual(f.attempts, ['waiting']);
    assert.deepEqual(f.seen, []);
  }
});

test('a full disk keeps the message waiting and says why', () => {
  let attempt: Attempt | undefined;
  const cb: AskCallbacks = { onDelta: () => {}, onDone: () => {}, onError: () => {} };
  trackDelivery(cb, (result) => void (attempt = result)).onError('Your computer is out of disk space.', undefined, 'disk_full');
  assert.deepEqual(attempt, { state: 'waiting', note: 'Your computer is out of disk space.' });
});

test('a refusal waits for the user, and an answered turn behaves like any other', () => {
  const refused = callbacks();
  refused.tracked.onError('This conversation changed.');
  assert.deepEqual(refused.attempts, ['failed']);
  assert.deepEqual(refused.seen, []);

  const answered = callbacks();
  answered.tracked.onAccepted!();
  answered.tracked.onInterrupted!('gap');
  answered.tracked.onError('Provider stopped.', 4);
  assert.deepEqual(answered.attempts, ['accepted']);
  assert.deepEqual(answered.seen, ['interrupted', 'error Provider stopped.']);

  const saved = callbacks();
  saved.tracked.onError('Provider stopped.', 2);
  assert.deepEqual(saved.attempts, ['accepted']);
});

test('a resend carries the same id and body, and the answer confirms it', async (t) => {
  const sockets: { sent: string[]; onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: (e: object) => void }[] = [];
  const client = new LucidRoomClient({
    url: 'ws://test/api/room?role=phone&device=this-one',
    getToken: async () => 'tok',
    socketFactory: () => {
      const socket = { sent: [] as string[], send: (data: string) => void socket.sent.push(data), close: () => {} };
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
    type: 'presence',
    daemonConnected: true,
    computer: { id: 'c1', name: 'Mac', pairedAt: '2026-09-10T00:00:00.000Z', lastSeenAt: '2026-09-10T00:00:00.000Z' },
    runtime: {
      protocol: 1,
      features: ['turn-queue', 'code'],
      permissions: ['coding'],
      defaults: { chat: 'claude', code: 'claude' },
      providers: {
        claude: { auth: 'authenticated', allowance: 'unknown' },
        codex: { auth: 'authenticated', allowance: 'unknown' },
      },
    },
  });
  const id = '01990000-0000-7000-8000-000000000001';
  const first = callbacks();
  const send = (cb: AskCallbacks) =>
    client.code('repo', 'fix it', cb, undefined, 'in-place', 'main', undefined, undefined, undefined, undefined, id);
  assert.equal(send(first.tracked), id);
  const frames = () => socket.sent.filter((data) => data.includes('fix it'));
  assert.equal(frames().length, 1, 'the computer is ready for the request');
  client.forget(id);
  const second = callbacks();
  send(second.tracked);
  assert.equal(frames()[1], frames()[0]);
  deliver({ type: 'accepted', requestId: id, seq: 1, at: 1, scope: { kind: 'code', repoId: 'repo', mode: 'in-place' } });
  assert.deepEqual(second.attempts, ['accepted']);
  assert.deepEqual(first.attempts, []);
});
