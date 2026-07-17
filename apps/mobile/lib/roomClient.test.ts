// Headless integration test for the room client's ledger wiring (#314). The FSM transitions are
// unit-tested in flightRecorder.test.ts; this drives the REAL LucidRoomClient against a fake
// WebSocket to prove each socket event maps to the right ledger transition — the wiring that
// otherwise only shows up on a device. Runs under node:test via tsx: the client is now
// platform-agnostic (the file store + WebSocket are injected), so it loads without expo/RN.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LucidRoomClient, type AskCallbacks, type TurnRecord } from './roomClient';
import type { FlightRecorderStore } from './flightRecorder';

const NOOP: AskCallbacks = { onDelta: () => {}, onDone: () => {}, onError: () => {} };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A fake WebSocket the test drives by hand — open()/message()/drop() stand in for the network. */
class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((e: { code?: number }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.onopen?.();
  }
  message(obj: unknown): void {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
  drop(code = 1006): void {
    this.onclose?.({ code });
  }
}

/** An in-memory recorder store so persistence is observable without expo-file-system. */
function memStore() {
  const box: { saved: TurnRecord[] | null } = { saved: null };
  const store: FlightRecorderStore = {
    async load() {
      return box.saved;
    },
    async save(records) {
      box.saved = records;
    },
  };
  return { store, box };
}

async function makeClient(
  opts: { firstTokenTimeoutMs?: number; autoIncident?: boolean; lostGraceMs?: number } = {}
) {
  const sockets: FakeSocket[] = [];
  const { store, box } = memStore();
  const client = new LucidRoomClient({
    url: 'ws://test/api/room?role=phone',
    getToken: async () => 'tok',
    recorderStore: store,
    firstTokenTimeoutMs: opts.firstTokenTimeoutMs,
    autoIncident: opts.autoIncident,
    lostGraceMs: opts.lostGraceMs,
    socketFactory: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s as unknown as WebSocket;
    },
  });
  await client.connect(); // awaits the token, then creates the first fake socket
  return { client, sockets, box, socket: () => sockets[sockets.length - 1]! };
}

/** How many auto-filed incident frames the phone has put on the wire. */
function autoIncidents(socket: FakeSocket): Record<string, unknown>[] {
  return socket.sent
    .map((s) => JSON.parse(s) as Record<string, unknown>)
    .filter((m) => m.kind === 'incident' && String(m.reason ?? '').startsWith('auto:'));
}
const presence = (socket: FakeSocket, daemonConnected: boolean) =>
  socket.message({ type: 'presence', daemonConnected, machine: 'Mac' });

function turn(client: LucidRoomClient, id: string): TurnRecord | undefined {
  return client.getLedger().find((t) => t.requestId === id);
}

test('happy path: a socket ask streams to done in the ledger', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  assert.equal(turn(client, id)!.state, 'sent');
  assert.equal(turn(client, id)!.transport, 'socket');
  socket().message({ type: 'delta', requestId: id, text: 'he', seq: 1 });
  assert.equal(turn(client, id)!.state, 'streaming');
  socket().message({ type: 'done', requestId: id, text: 'hello', seq: 2 });
  const rec = turn(client, id)!;
  assert.equal(rec.state, 'done');
  assert.equal(rec.seq, 2);
  assert.equal(rec.frames, 1);
  client.close();
});

test('a send before the socket opens is queued, then flushed to sent on open', async () => {
  const { client, socket } = await makeClient();
  const id = client.ask('hi', NOOP); // status is 'connecting' → routed to the outbox
  assert.equal(turn(client, id)!.state, 'queued');
  assert.equal(turn(client, id)!.transport, 'outbox');
  socket().open(); // onopen flushes the outbox
  assert.equal(turn(client, id)!.state, 'sent');
  client.close();
});

test('a drop mid-stream marks the turn lost', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'delta', requestId: id, text: 'he', seq: 1 });
  assert.equal(turn(client, id)!.state, 'streaming');
  socket().drop();
  assert.equal(turn(client, id)!.state, 'lost');
  client.close();
});

test('timeout → lost → recovered → done when a late frame arrives', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 30 });
  socket().open();
  const id = client.ask('hi', NOOP);
  await tick(60); // first-token deadline elapses with no frame
  assert.equal(turn(client, id)!.state, 'lost'); // timeout → markLost
  socket().message({ type: 'delta', requestId: id, text: 'he', seq: 1 }); // it wasn't dead
  assert.equal(turn(client, id)!.state, 'streaming');
  socket().message({ type: 'done', requestId: id, text: 'he', seq: 2 });
  const states = turn(client, id)!.transitions.map((t) => t.state);
  for (const s of ['sent', 'timeout', 'lost', 'recovered', 'streaming', 'done'])
    assert.ok(states.includes(s as never), `expected a ${s} transition, got ${states.join(',')}`);
  client.close();
});

test('a freshStart done is recorded as a session reset', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  const rec = turn(client, id)!;
  assert.equal(rec.state, 'done');
  assert.equal(rec.sessionReset, true);
  client.close();
});

test('the stop button records a cancelled turn', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  client.stop(id);
  assert.equal(turn(client, id)!.state, 'cancelled');
  client.close();
});

test('the ledger persists to the injected store on background', async () => {
  const { client, socket, box } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1 });
  client.noteBackground(); // flushes the recorder
  await tick(10);
  assert.ok(box.saved, 'expected a persisted ledger');
  assert.equal(box.saved!.find((t) => t.requestId === id)?.state, 'done');
  client.close();
});

test('sendIncident ships the ledger + snapshot and surfaces the daemon ack (#314 step 4)', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1 });

  let ack: { written: boolean; path?: string; summary?: string } | undefined;
  client.sendIncident({ onAck: (a) => (ack = a) }, { reason: 'test' });

  // An `incident` frame went out carrying the ledger, the snapshot, and the reason.
  const sent = socket().sent.map((s) => JSON.parse(s) as Record<string, unknown>);
  const inc = sent.find((m) => m.kind === 'incident')!;
  assert.ok(inc, 'expected an incident frame on the wire');
  assert.ok(Array.isArray(inc.ledger) && (inc.ledger as unknown[]).length >= 1);
  assert.equal((inc.snapshot as { status?: string }).status, 'open');
  assert.equal(inc.reason, 'test');

  // The daemon acks under the incident request's own id → onAck fires with the class.
  socket().message({
    requestId: inc.id,
    kind: 'incident',
    written: true,
    path: '/Users/x/.lucidity/incidents/z.json',
    summary: 'inbound-loss: 0190… [HALF_OPEN]',
  });
  assert.ok(ack, 'expected an ack');
  assert.equal(ack!.written, true);
  assert.match(ack!.summary!, /inbound-loss/);
  client.close();
});

// ── Full-auto incidents (#314 step 5) — file with no tap, guarded hard ──

test('a session-reset auto-files an incident when the Mac is reachable', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  presence(socket(), true);
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  const auto = autoIncidents(socket());
  assert.equal(auto.length, 1);
  assert.equal(auto[0]!.focusRequestId, id);
  assert.match(String(auto[0]!.reason), /session reset/);
  client.close();
});

test('no auto-incident when the daemon is not in the room (undeliverable)', async () => {
  const { client, socket } = await makeClient();
  socket().open(); // daemon presence never announced → daemonConnected stays false
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  assert.equal(autoIncidents(socket()).length, 0);
  client.close();
});

test('autoIncident:false disables it — the manual paperplane still works', async () => {
  const { client, socket } = await makeClient({ autoIncident: false });
  socket().open();
  presence(socket(), true);
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  assert.equal(autoIncidents(socket()).length, 0);
  client.close();
});

test('a burst of bad turns files ONE auto-incident (throttled, whole ledger rides along)', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  presence(socket(), true);
  for (let i = 0; i < 3; i++) {
    const id = client.ask('hi', NOOP);
    socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  }
  assert.equal(autoIncidents(socket()).length, 1); // 5-min gap throttles the rest
  client.close();
});

test('a turn that gives up (timeout → lost → gave up) auto-files', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20, lostGraceMs: 30 });
  socket().open();
  presence(socket(), true);
  const id = client.ask('hi', NOOP); // no frames ever arrive
  await tick(90); // first-token deadline, then the (shortened) grace, both elapse
  assert.equal(turn(client, id)!.state, 'lost');
  assert.equal(autoIncidents(socket()).length, 1);
  assert.match(String(autoIncidents(socket())[0]!.reason), /cut off/);
  client.close();
});

// ── Pull-error recovery race (bug from the live #314 bundle) ──

test('a non-retryable pull error gives up without a phantom "recovered"', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20, lostGraceMs: 10_000 });
  socket().open();
  const id = client.ask('hi', NOOP);
  await tick(40); // no frames → first-token deadline → markLost
  assert.equal(turn(client, id)!.state, 'lost');
  client.pull(id, 0, NOOP); // a durable pull is now outstanding
  // The daemon says the log is gone — a non-retryable error under the turn's id.
  socket().message({ type: 'error', requestId: id, message: 'This turn is no longer available.' });
  const states = turn(client, id)!.transitions.map((t) => t.state);
  assert.ok(!states.includes('recovered'), `no phantom recovered; got ${states.join(',')}`);
  assert.equal(turn(client, id)!.transitions.at(-1)!.detail, 'gave up');
  assert.ok(turn(client, id)!.endedAt);
  client.close();
});

test('a retryable pull-deferred error keeps the grace timer, so the turn still settles', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20, lostGraceMs: 40 });
  socket().open();
  const id = client.ask('hi', NOOP);
  await tick(30); // first-token deadline → markLost (grace timer armed)
  client.pull(id, 0, NOOP);
  // Daemon mid-reconnect → a RETRYABLE pull error. Before the fix this phantom-recovered the turn
  // and cleared its grace timer, orphaning it forever; now it stays lost with the timer running.
  socket().message({ type: 'error', requestId: id, retryable: true, message: 'daemon offline' });
  await tick(60); // let the original grace window elapse
  assert.equal(turn(client, id)!.transitions.at(-1)!.detail, 'gave up'); // settled, not orphaned
  client.close();
});

// ── Pull-error recovery race (the #314 bundle's recovered→gaveUp same-ms artifact) ──

test("a pull's error frame does not log a phantom 'recovered' before giving up", async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20 });
  socket().open();
  const id = client.ask('hi', NOOP);
  await tick(35); // no first token → timeout → lost
  assert.equal(turn(client, id)!.state, 'lost');
  client.pull(id, 0, NOOP); // marks it pulling
  // The daemon says the log is gone → a non-retryable error under the same id.
  socket().message({
    type: 'error',
    requestId: id,
    message: 'This turn is no longer available to resume.',
  });
  const states = turn(client, id)!.transitions.map(
    (t) => t.state + (t.detail ? '/' + t.detail : '')
  );
  assert.ok(!states.includes('recovered'), `no phantom recover, got ${states.join(',')}`);
  assert.ok(
    states.some((s) => s.endsWith('gave up')),
    'the turn settles as gave up'
  );
  assert.ok(turn(client, id)!.endedAt, 'ended');
  client.close();
});

test('a retryable pull-deferred error keeps the turn lost WITH its grace timer (still settles)', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20, lostGraceMs: 40 });
  socket().open();
  const id = client.ask('hi', NOOP);
  await tick(30); // timeout → lost, grace timer now running
  client.pull(id, 0, NOOP);
  // Daemon mid-reconnect → a retryable error: the pull is deferred, NOT given up.
  socket().message({ type: 'error', requestId: id, retryable: true, message: 'daemon offline' });
  const midStates = turn(client, id)!.transitions.map((t) => t.state);
  assert.ok(!midStates.includes('recovered'), 'the deferred error is not a recovery');
  // Because recovering never cleared the grace timer, it still fires and settles the turn.
  await tick(60);
  assert.ok(turn(client, id)!.endedAt, 'the grace timer still settled it (no orphaned turn)');
  client.close();
});
