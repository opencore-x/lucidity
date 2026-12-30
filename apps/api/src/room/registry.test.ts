import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomRegistry, CLOSE_OTHER_DEVICE, type PeerSocket } from './registry.js';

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

// Daemon→phone turn frames on the wire. The DAEMON authors `seq` (in its turn log); the
// relay forwards/replays these strings verbatim and never rewrites the `seq`.
const delta = (rid: string, text: string, seq: number) => JSON.stringify({ type: 'delta', requestId: rid, text, seq });
const done = (rid: string, text: string, seq: number) => JSON.stringify({ type: 'done', requestId: rid, text, seq });
const parse = (d: string | ArrayBuffer | Uint8Array) => JSON.parse(d as string) as Record<string, unknown>;

test('daemon queue restrictions pass through live and replayed frames verbatim', () => {
  const registry = new RoomRegistry();
  const phone = fakeSocket(), reconnect = fakeSocket();
  registry.join('user', 'daemon', fakeSocket());
  registry.join('user', 'phone', phone);
  const frame = JSON.stringify({ type: 'queue_state', requestId: 'queued-task', state: 'queued', seq: 2, separateTurn: 'scheduled-task' });
  assert.equal(registry.forward('user', 'daemon', frame), true);
  assert.equal(phone.sent.at(-1), frame);
  registry.replayTo('user', reconnect);
  assert.deepEqual(reconnect.sent, [frame]);
});

test('control device names follow verified ownership, reconnects and account isolation', () => {
  const reg = new RoomRegistry();
  const mac = fakeSocket(), phone = fakeSocket(), reconnected = fakeSocket(), other = fakeSocket();
  reg.join('user', 'daemon', fakeSocket());
  reg.join('user', 'phone', mac, { deviceId: 'mac', profile: { name: 'Mac mini', kind: 'desktop' } });
  reg.join('user', 'phone', phone, { deviceId: 'phone', observe: true, profile: { name: 'iPhone', kind: 'phone' } });
  assert.equal(reg.controlPresence('user', phone).controllerId, 'mac');
  reg.identify('user', other, { name: 'Forged', kind: 'tablet' });
  assert.equal(reg.controlPresence('user', phone).devices.length, 2);
  reg.identify('user', phone, { name: 'Work iPhone', kind: 'phone' });
  reg.leave('user', 'phone', phone);
  assert.equal(reg.controlPresence('user', mac).devices.find(d => d.id === 'phone')?.connected, false);
  reg.join('user', 'phone', reconnected, { deviceId: 'phone', observe: true, takeover: true });
  const state = reg.controlPresence('user', reconnected);
  assert.equal(state.controllerId, 'phone');
  assert.equal(state.deviceId, 'phone');
  assert.deepEqual(state.devices.find(d => d.id === 'phone'), { id: 'phone', name: 'Work iPhone', kind: 'phone', connected: true });
  assert.deepEqual(reg.controlPresence('other', other).devices, []);
  reg.forgetAccount('user');
  assert.deepEqual(reg.controlPresence('user', reconnected).devices, []);
});

test('account deletion closes all peers and drops buffered replies without affecting another account', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket(), daemon = fakeSocket(), observer = fakeSocket(), other = fakeSocket();
  reg.join('deleted', 'phone', phone, { deviceId: 'phone' });
  reg.join('deleted', 'daemon', daemon);
  reg.join('deleted', 'phone', observer, { deviceId: 'observer', observe: true });
  reg.join('other', 'phone', other);
  reg.forward('deleted', 'daemon', done('turn', 'Private reply', 1));
  reg.forgetAccount('deleted');
  for (const peer of [phone, daemon, observer]) assert.equal(peer.closedWith(), 4401);
  assert.equal(other.closedWith(), undefined);
  const replacement = fakeSocket();
  reg.replayTo('deleted', replacement);
  assert.deepEqual(replacement.sent, []);
  assert.equal(reg.peer('deleted', 'daemon'), undefined);
  assert.equal(reg.isObserver('deleted', observer), false);
});

test('a public device ID cannot replace a different sign-in or its connection', () => {
  const registry = new RoomRegistry();
  const deviceId = 'public-id';
  const automatic = { deviceId, automaticControl: true };
  const original = fakeSocket(), copy = fakeSocket(), fresh = fakeSocket(), copyRetry = fakeSocket();
  assert.equal(registry.join('account', 'phone', original, { deviceId, principal: 'initial' }), true);
  assert.equal(registry.join('account', 'phone', fakeSocket(), { principal: 'without-id' }), false);
  assert.equal(registry.join('account', 'phone', copy, { ...automatic, principal: 'copy' }), true);
  assert.equal(registry.join('account', 'phone', copyRetry, { ...automatic, principal: 'copy' }), true);
  assert.equal(registry.peer('account', 'phone'), original);
  assert.equal(registry.controllerPrincipal('account'), 'initial');
  assert.equal(original.closedWith(), undefined);
  assert.equal(copy.closedWith(), 4409);
  assert.equal(registry.join('account', 'phone', fresh, { deviceId, principal: 'initial' }), true);
  assert.equal(registry.peer('account', 'phone'), fresh);
  assert.equal(original.closedWith(), 4409);
});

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

// ---- Two devices, one phone slot (#221) ------------------------------------
// Without a device id nothing above changes (see the test right before this block): the daemon
// sends none, and neither did any phone build before this shipped.

test('a different device is turned away and the incumbent keeps the room', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket();
  const sim = fakeSocket();
  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  assert.equal(reg.join('u1', 'phone', phone, { deviceId: 'phone-1' }), true);
  assert.equal(reg.join('u1', 'phone', sim, { deviceId: 'sim-2' }), false);

  assert.equal(sim.closedWith(), CLOSE_OTHER_DEVICE);
  assert.deepEqual(parse(sim.sent[0]!), { type: 'device_conflict', outcome: 'rejected' });
  // The incumbent is untouched — not closed, not told anything, still the room's phone.
  assert.equal(phone.closedWith(), undefined);
  assert.equal(reg.peer('u1', 'phone'), phone);
  reg.forward('u1', 'daemon', 'hello');
  assert.deepEqual(phone.sent, ['hello']);
});

test('the same device reconnecting replaces itself silently', () => {
  const reg = new RoomRegistry();
  const before = fakeSocket();
  const after = fakeSocket();
  reg.join('u1', 'phone', before, { deviceId: 'phone-1' });
  assert.equal(reg.join('u1', 'phone', after, { deviceId: 'phone-1' }), true);

  assert.equal(before.closedWith(), 4409);
  assert.deepEqual(before.sent, []); // an ordinary reconnect is not a conflict
  assert.equal(reg.peer('u1', 'phone'), after);
});

test('takeover claims the room and tells the device that lost it', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket();
  const sim = fakeSocket();
  reg.join('u1', 'phone', phone, { deviceId: 'phone-1' });
  assert.equal(reg.join('u1', 'phone', sim, { deviceId: 'sim-2', takeover: true }), true);

  assert.deepEqual(parse(phone.sent[0]!), { type: 'device_conflict', outcome: 'evicted' });
  assert.equal(phone.closedWith(), 4409);
  assert.equal(reg.peer('u1', 'phone'), sim);
  assert.deepEqual(sim.sent, []);
});

test('a device id on only one side stays last-writer-wins', () => {
  const reg = new RoomRegistry();
  const old = fakeSocket();
  const fresh = fakeSocket();
  reg.join('u1', 'phone', old); // an older build, no id
  assert.equal(reg.join('u1', 'phone', fresh, { deviceId: 'phone-1' }), true);
  assert.equal(old.closedWith(), 4409);
  assert.equal(reg.peer('u1', 'phone'), fresh);
});

test('leaving forgets the device, so the next joiner is not turned away', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket();
  const sim = fakeSocket();
  reg.join('u1', 'phone', phone, { deviceId: 'phone-1' });
  reg.leave('u1', 'phone', phone);
  assert.equal(reg.join('u1', 'phone', sim, { deviceId: 'sim-2' }), true);
  assert.equal(sim.closedWith(), undefined);
});

test('a desktop with explicit control never claims an empty room on startup', () => {
  const reg = new RoomRegistry();
  const desktop = fakeSocket();
  reg.join('u1', 'phone', desktop, { deviceId: 'desktop', observe: true, explicitControl: true });
  assert.equal(reg.peer('u1', 'phone'), undefined);
  assert.equal(reg.isObserver('u1', desktop), true);
  const phone = fakeSocket();
  reg.join('u1', 'phone', phone, { deviceId: 'phone', observe: true });
  assert.equal(reg.peer('u1', 'phone'), phone);
  reg.leave('u1', 'phone', phone);
  assert.equal(reg.isObserver('u1', desktop), true);
  reg.leave('u1', 'phone', desktop);
  assert.equal(reg.stats().users, 0);
});

test('observers stay read-only across a controller disconnect and reconnect', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket(), desktop = fakeSocket();
  reg.join('u1', 'phone', phone, { deviceId: 'phone' });
  reg.join('u1', 'phone', desktop, { deviceId: 'desktop', observe: true });
  reg.leave('u1', 'phone', phone);
  assert.equal(reg.peer('u1', 'phone'), undefined);
  assert.equal(reg.device('u1', 'phone'), 'phone');
  assert.equal(reg.isObserver('u1', desktop), true);
  assert.deepEqual(reg.phones('u1'), [desktop]);

  const desktopAgain = fakeSocket();
  reg.join('u1', 'phone', desktopAgain, { deviceId: 'desktop', observe: true });
  reg.leave('u1', 'phone', desktop);
  assert.equal(reg.isObserver('u1', desktopAgain), true);
  assert.equal(reg.peer('u1', 'phone'), undefined);

  const phoneAgain = fakeSocket();
  reg.join('u1', 'phone', phoneAgain, { deviceId: 'phone', observe: true });
  reg.leave('u1', 'phone', phone); // late close cannot displace the new socket
  assert.equal(reg.peer('u1', 'phone'), phoneAgain);
  assert.equal(reg.isObserver('u1', phoneAgain), false);
  assert.deepEqual(phoneAgain.sent, []);
  assert.deepEqual(reg.phones('u1'), [phoneAgain, desktopAgain]);
});

test('Use here can claim an absent controller, and its late reconnect stays read-only', () => {
  const reg = new RoomRegistry();
  const phone = fakeSocket(), desktop = fakeSocket();
  reg.join('u1', 'daemon', fakeSocket());
  reg.join('u1', 'phone', phone, { deviceId: 'phone' });
  reg.leave('u1', 'phone', phone);
  reg.join('u1', 'phone', desktop, { deviceId: 'desktop', observe: true, takeover: true });
  assert.equal(reg.peer('u1', 'phone'), desktop);
  assert.equal(reg.device('u1', 'phone'), 'desktop');
  const phoneAgain = fakeSocket();
  reg.join('u1', 'phone', phoneAgain, { deviceId: 'phone', observe: true });
  assert.equal(reg.isObserver('u1', phoneAgain), true);
  reg.leave('u1', 'phone', phone);
  assert.equal(reg.peer('u1', 'phone'), desktop);
});

test('a connected daemon retains ownership after all UI sockets leave', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket(), phone = fakeSocket(), desktop = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  reg.join('u1', 'phone', phone, { deviceId: 'phone' });
  reg.leave('u1', 'phone', phone);
  reg.join('u1', 'phone', desktop, { deviceId: 'desktop', observe: true });
  assert.equal(reg.isObserver('u1', desktop), true);
  reg.leave('u1', 'daemon', daemon);
  assert.equal(reg.device('u1', 'phone'), 'phone');
  reg.leave('u1', 'phone', desktop);
  assert.equal(reg.stats().users, 0);
});

test('a notify that throws still lets the join finish', () => {
  const reg = new RoomRegistry();
  const dead = fakeSocket();
  dead.send = () => {
    throw new Error('socket is gone');
  };
  reg.join('u1', 'phone', dead, { deviceId: 'phone-1' });
  assert.equal(reg.join('u1', 'phone', fakeSocket(), { deviceId: 'sim-2', takeover: true }), true);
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
  reg.join('u1', 'daemon', daemon, { machine: 'Mac Mini' });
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
  reg.join('u1', 'daemon', daemon, { machine: 'Mac Mini' });
  assert.equal(reg.peer('u1', 'phone'), phone);
  assert.equal(reg.peer('u1', 'daemon'), daemon);
  assert.equal(reg.peer('nobody', 'phone'), undefined);
});

test('a blank machine name is normalized to undefined (offline shows no name)', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon, { machine: '   ' });
  assert.equal(reg.presence('u1').machine, null);
});

// ---- Buffer + replay + dedup (#88) ----------------------------------------

test('buffers daemon frames while the phone is absent and replays them (incl. done) on join', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon);

  // No phone connected — a live-only relay would drop all three permanently.
  assert.equal(reg.forward('u1', 'daemon', delta('r1', 'Hel', 1)), false);
  assert.equal(reg.forward('u1', 'daemon', delta('r1', 'lo', 2)), false);
  assert.equal(reg.forward('u1', 'daemon', done('r1', 'Hello', 3)), false);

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

test("preserves the daemon's seq verbatim across live delivery and replay (dedup input for the phone)", () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  const phone = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  reg.join('u1', 'phone', phone);

  reg.forward('u1', 'daemon', delta('r1', 'A', 1)); // live, daemon seq 1
  reg.forward('u1', 'daemon', delta('r1', 'B', 2)); // live, daemon seq 2
  assert.deepEqual(
    phone.sent.map(parse).map((f) => f.seq),
    [1, 2],
  );

  // Phone drops mid-turn; the turn isn't terminated, so it stays buffered.
  reg.leave('u1', 'phone', phone);
  reg.forward('u1', 'daemon', done('r1', 'AB', 3)); // arrives while the phone is away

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

test('never rewrites the daemon-authored seq — it forwards and replays it untouched', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  const phone = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  reg.join('u1', 'phone', phone);

  // The daemon's seq is an opaque number to the relay; a relay that re-stamped from 1
  // would break the phone's cross-source dedup. Assert it survives exactly.
  reg.forward('u1', 'daemon', delta('r1', 'x', 42));
  assert.equal(parse(phone.sent[0]).seq, 42);

  // And on replay too (turn not terminated → still buffered).
  reg.leave('u1', 'phone', phone);
  const phone2 = fakeSocket();
  reg.join('u1', 'phone', phone2);
  reg.replayTo('u1', phone2);
  assert.equal(parse(phone2.sent[0]).seq, 42);
});

test('evicts a turn when its terminal frame is delivered to a live phone', () => {
  const reg = new RoomRegistry();
  const daemon = fakeSocket();
  const phone = fakeSocket();
  reg.join('u1', 'daemon', daemon);
  reg.join('u1', 'phone', phone);

  reg.forward('u1', 'daemon', delta('r1', 'x', 1));
  reg.forward('u1', 'daemon', done('r1', 'x', 2)); // (d) delivered live → buffer evicted

  const phone2 = fakeSocket();
  reg.join('u1', 'phone', phone2);
  reg.replayTo('u1', phone2);
  assert.deepEqual(phone2.sent, []);
});

test('bounds buffered turns per user, evicting the oldest', () => {
  const reg = new RoomRegistry({ maxTurnsPerUser: 2 });
  const daemon = fakeSocket();
  reg.join('u1', 'daemon', daemon); // no phone → everything buffers

  reg.forward('u1', 'daemon', delta('rA', 'a', 1));
  reg.forward('u1', 'daemon', delta('rB', 'b', 1));
  reg.forward('u1', 'daemon', delta('rC', 'c', 1)); // 3rd turn evicts rA (oldest)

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
  reg.forward('u1', 'daemon', delta('r1', '1', 1));
  reg.forward('u1', 'daemon', delta('r1', '2', 2));
  reg.forward('u1', 'daemon', delta('r1', '3', 3)); // dropped from the buffer (cap)
  reg.forward('u1', 'daemon', done('r1', 'final', 4)); // terminal is always kept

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
  reg.forward('u1', 'daemon', delta('r1', 'x', 1)); // buffered at t=1000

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
