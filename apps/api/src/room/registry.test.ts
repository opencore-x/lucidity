import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomRegistry, type PeerSocket } from './registry.js';

/** A fake socket that records what it received and whether it was closed. */
function fakeSocket() {
  const sent: Array<string | ArrayBuffer | Uint8Array> = [];
  let closedWith: number | undefined;
  const sock: PeerSocket & { sent: typeof sent; closedWith: () => number | undefined } = {
    send: (d) => sent.push(d),
    close: (code) => {
      closedWith = code;
    },
    sent,
    closedWith: () => closedWith,
  };
  return sock;
}

// Daemon→phone turn frames on the wire (JSON strings the relay stamps `seq` onto).
const delta = (rid: string, text: string) => JSON.stringify({ type: 'delta', requestId: rid, text });
const done = (rid: string, text: string) => JSON.stringify({ type: 'done', requestId: rid, text });
const parse = (d: string | ArrayBuffer | Uint8Array) => JSON.parse(d as string) as Record<string, unknown>;

test('forward bridges phone -> daemon and daemon -> phone by userId', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket();
  const daemon = fakeSocket();
  reg.join('u1', 'phone', phone);
  reg.join('u1', 'daemon', daemon);

  assert.equal(reg.forward('u1', 'phone', 'cipher-A'), true);
  assert.equal(reg.forward('u1', 'daemon', 'cipher-B'), true);
  assert.deepEqual(daemon.sent, ['cipher-A']);
  assert.deepEqual(phone.sent, ['cipher-B']);
});

test('forward is opaque — bytes pass through untouched', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket();
  const daemon = fakeSocket();
  reg.join('u1', 'phone', phone);
  reg.join('u1', 'daemon', daemon);

  const bytes = new Uint8Array([1, 2, 3, 255]);
  reg.forward('u1', 'phone', bytes);
  assert.equal(daemon.sent[0], bytes); // same reference, never copied/parsed
});

test('forward does not cross users', () => {
  const reg = new RoomRegistry();
  const d1 = fakeSocket();
  const d2 = fakeSocket();
  reg.join('u1', 'daemon', d1);
  reg.join('u2', 'daemon', d2);
  reg.join('u1', 'phone', fakeSocket());

  reg.forward('u1', 'phone', 'for-u1');
  assert.deepEqual(d1.sent, ['for-u1']);
  assert.deepEqual(d2.sent, []);
});

test('forward returns false when the counterpart is absent', () => {
  const reg = new RoomRegistry();
  reg.join('u1', 'phone', fakeSocket());
  assert.equal(reg.forward('u1', 'phone', 'x'), false);
});

test('reconnect: a new same-role peer replaces and closes the old one', () => {
  const reg = new RoomRegistry();
  const oldPhone = fakeSocket();
  const newPhone = fakeSocket();
  const daemon = fakeSocket();
  reg.join('u1', 'phone', oldPhone);
  reg.join('u1', 'daemon', daemon);
  reg.join('u1', 'phone', newPhone);

  assert.equal(oldPhone.closedWith(), 4409);
  reg.forward('u1', 'daemon', 'hello');
  assert.deepEqual(newPhone.sent, ['hello']);
  assert.deepEqual(oldPhone.sent, []);
});

test('leave from a superseded socket does not evict the live one', () => {
  const reg = new RoomRegistry();
  const oldPhone = fakeSocket();
  const newPhone = fakeSocket();
  reg.join('u1', 'phone', oldPhone);
  reg.join('u1', 'phone', newPhone); // supersedes old
  reg.leave('u1', 'phone', oldPhone); // late close from the old conn

  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  assert.equal(reg.forward('u1', 'daemon', 'still-here'), true);
  assert.deepEqual(newPhone.sent, ['still-here']);
});

test('stats counts users, peers, and paired rooms', () => {
  const reg = new RoomRegistry();
  reg.join('u1', 'phone', fakeSocket());
  reg.join('u1', 'daemon', fakeSocket());
  reg.join('u2', 'daemon', fakeSocket());
  assert.deepEqual(reg.stats(), { users: 2, phones: 1, daemons: 2, paired: 1 });
});

test('room entry is freed when both peers leave', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket();
  const daemon = fakeSocket();
  reg.join('u1', 'phone', phone);
  reg.join('u1', 'daemon', daemon);
  reg.leave('u1', 'phone', phone);
  reg.leave('u1', 'daemon', daemon);
  assert.deepEqual(reg.stats(), { users: 0, phones: 0, daemons: 0, paired: 0 });
});

test('presence reflects daemon connection + machine name', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket();
  reg.join('u1', 'phone', phone);
  // Phone alone: daemon offline, no machine.
  assert.deepEqual(reg.presence('u1'), { daemonConnected: false, machine: null });

  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon, 'Mac Mini');
  assert.deepEqual(reg.presence('u1'), { daemonConnected: true, machine: 'Mac Mini' });

  // Daemon leaves → offline again, machine cleared.
  reg.leave('u1', 'daemon', daemon);
  assert.deepEqual(reg.presence('u1'), { daemonConnected: false, machine: null });
});

test('peer returns the counterpart socket for server-originated sends', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket();
  const daemon = fakeSocket();
  reg.join('u1', 'phone', phone);
  reg.join('u1', 'daemon', daemon, 'Mac Mini');
  assert.equal(reg.peer('u1', 'phone'), phone);
  assert.equal(reg.peer('u1', 'daemon'), daemon);
  assert.equal(reg.peer('nobody', 'phone'), undefined);
});

test('a blank machine name is normalized to undefined (offline shows no name)', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon, '   ');
  assert.equal(reg.presence('u1').machine, null);
});

// ---- Buffer + replay + dedup (#88) ----------------------------------------

test('buffers daemon frames while the phone is absent and replays them (incl. done) on join', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon);

  // No phone connected — a live-only relay would drop all three permanently.
  assert.equal(reg.forward('u1', 'daemon', delta('r1', 'Hel')), false);
  assert.equal(reg.forward('u1', 'daemon', delta('r1', 'lo')), false);
  assert.equal(reg.forward('u1', 'daemon', done('r1', 'Hello')), false);

  const phone = fakeSocket();
  reg.join('u1', 'phone', phone);
  reg.replayTo('u1', phone);

  const frames = phone.sent.map(parse);
  assert.deepEqual(
    frames.map((f) => f.text),
    ['Hel', 'lo', 'Hello'],
  );
  assert.deepEqual(
    frames.map((f) => f.seq),
    [1, 2, 3],
  );
  assert.equal(frames[2].type, 'done'); // (b) the terminal answer is delivered post-join

  // Terminal delivered via replay → the turn is evicted; a second join replays nothing.
  const phone2 = fakeSocket();
  reg.join('u1', 'phone', phone2);
  reg.replayTo('u1', phone2);
  assert.deepEqual(phone2.sent, []);
});

test('stamps a stable monotonic seq across live delivery and replay (dedup input for the phone)', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  const phone = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  reg.join('u1', 'phone', phone);

  reg.forward('u1', 'daemon', delta('r1', 'A')); // live, seq 1
  reg.forward('u1', 'daemon', delta('r1', 'B')); // live, seq 2
  assert.deepEqual(
    phone.sent.map(parse).map((f) => f.seq),
    [1, 2],
  );

  // Phone drops mid-turn; the turn isn't terminated, so it stays buffered.
  reg.leave('u1', 'phone', phone);
  reg.forward('u1', 'daemon', done('r1', 'AB')); // arrives while the phone is away

  const phone2 = fakeSocket();
  reg.join('u1', 'phone', phone2);
  reg.replayTo('u1', phone2);
  const replayed = phone2.sent.map(parse);
  // (c) Replay re-sends the already-seen deltas at their ORIGINAL seq (1,2) — which the
  // real client drops as seq ≤ last-seen — then the missed terminal at seq 3.
  assert.deepEqual(
    replayed.map((f) => f.seq),
    [1, 2, 3],
  );
  assert.equal(replayed[2].text, 'AB');
});

test('evicts a turn when its terminal frame is delivered to a live phone', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  const phone = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  reg.join('u1', 'phone', phone);

  reg.forward('u1', 'daemon', delta('r1', 'x'));
  reg.forward('u1', 'daemon', done('r1', 'x')); // (d) delivered live → buffer evicted

  const phone2 = fakeSocket();
  reg.join('u1', 'phone', phone2);
  reg.replayTo('u1', phone2);
  assert.deepEqual(phone2.sent, []);
});

test('bounds buffered turns per user, evicting the oldest', () => {
  const reg = new RoomRegistry({ maxTurnsPerUser: 2 });
  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon); // no phone → everything buffers

  reg.forward('u1', 'daemon', delta('rA', 'a'));
  reg.forward('u1', 'daemon', delta('rB', 'b'));
  reg.forward('u1', 'daemon', delta('rC', 'c')); // 3rd turn evicts rA (oldest)

  const phone = fakeSocket();
  reg.join('u1', 'phone', phone);
  reg.replayTo('u1', phone);
  assert.deepEqual(
    phone.sent.map(parse).map((f) => f.requestId),
    ['rB', 'rC'],
  );
});

test('retains the terminal frame even when the per-turn frame cap is exceeded', () => {
  const reg = new RoomRegistry({ maxFramesPerTurn: 2 });
  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  reg.forward('u1', 'daemon', delta('r1', '1'));
  reg.forward('u1', 'daemon', delta('r1', '2'));
  reg.forward('u1', 'daemon', delta('r1', '3')); // dropped from the buffer (cap)
  reg.forward('u1', 'daemon', done('r1', 'final')); // terminal is always kept

  const phone = fakeSocket();
  reg.join('u1', 'phone', phone);
  reg.replayTo('u1', phone);
  const frames = phone.sent.map(parse);
  assert.deepEqual(
    frames.map((f) => f.text),
    ['1', '2', 'final'],
  );
});

test('evicts buffered turns past the TTL (sweep and on replay)', () => {
  let clock = 1000;
  const reg = new RoomRegistry({ ttlMs: 5000, now: () => clock });
  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  reg.forward('u1', 'daemon', delta('r1', 'x')); // buffered at t=1000

  clock = 1000 + 5001; // past the TTL
  reg.sweepExpired();

  const phone = fakeSocket();
  reg.join('u1', 'phone', phone);
  reg.replayTo('u1', phone);
  assert.deepEqual(phone.sent, []); // swept, nothing to replay
});

test('non-JSON and binary daemon frames pass through untouched and are never buffered', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  const phone = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  reg.join('u1', 'phone', phone);

  const bytes = new Uint8Array([1, 2, 3, 255]);
  reg.forward('u1', 'daemon', 'not-json'); // opaque control frame
  reg.forward('u1', 'daemon', bytes); // binary
  assert.equal(phone.sent[0], 'not-json'); // verbatim, no seq stamped
  assert.equal(phone.sent[1], bytes); // same reference, never copied/parsed

  const phone2 = fakeSocket();
  reg.join('u1', 'phone', phone2);
  reg.replayTo('u1', phone2);
  assert.deepEqual(phone2.sent, []); // nothing correlated → nothing buffered
});
