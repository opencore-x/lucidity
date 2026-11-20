import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomRegistry, type PeerSocket } from './registry.js';

function peer() {
  return { sent: [] as unknown[], closed: false,
    send(value: unknown) { this.sent.push(value); }, close() { this.closed = true; } } satisfies PeerSocket & { sent: unknown[]; closed: boolean };
}

test('attention follows input, expires for foreground, and never closes another device', () => {
  let now = 1000;
  const room = new RoomRegistry({ now: () => now });
  const mac = peer(), phone = peer(), daemon = peer();
  room.join('a', 'daemon', daemon);
  room.join('a', 'phone', mac, { deviceId: 'mac', automaticControl: true });
  assert.equal(room.readOnly('a', mac), false);
  assert.equal(room.activity('a', mac, 'foreground'), true);
  room.activity('a', mac, 'input');
  room.join('a', 'phone', phone, { deviceId: 'phone', automaticControl: true });
  assert.equal(room.activity('a', phone, 'foreground'), false);
  assert.equal(room.controlPresence('a', phone).controllerId, 'mac');
  const stream = JSON.stringify({ type: 'delta', requestId: 'turn', seq: 1, text: 'Hello' });
  room.forward('a', 'daemon', stream);
  assert.deepEqual(mac.sent, [stream]); assert.deepEqual(phone.sent, [stream]);
  now += 31_000;
  assert.equal(room.activity('a', phone, 'foreground'), true);
  assert.equal(room.activity('a', mac, 'input'), true);
  assert.equal(room.controlPresence('a', phone).controlRevision, 3);
  assert.equal(phone.closed, false); assert.equal(mac.closed, false);
  room.activity('a', mac, 'background');
  assert.equal(room.activity('a', phone, 'foreground'), true);
  assert.equal(room.activity('another-account', mac, 'input'), false);
});

test('late connections and legacy takeovers preserve automatic observers', () => {
  const room = new RoomRegistry();
  const mac = peer(), phone = peer(), reconnect = peer(), legacy = peer();
  room.join('a', 'phone', mac, { deviceId: 'mac', automaticControl: true });
  room.activity('a', mac, 'input');
  room.join('a', 'phone', phone, { deviceId: 'phone', automaticControl: true });
  room.activity('a', phone, 'input');
  room.join('a', 'phone', reconnect, { deviceId: 'mac', automaticControl: true });
  assert.equal(mac.closed, true);
  assert.equal(room.activity('a', mac, 'input'), false);
  assert.equal(room.controlPresence('a', reconnect).controllerId, 'phone');
  room.leave('a', 'phone', mac);
  assert.equal(room.phones('a').includes(reconnect), true);
  room.join('a', 'phone', legacy, { deviceId: 'old', takeover: true });
  assert.equal(phone.closed, false);
  assert.equal(room.readOnly('a', phone), false);
  room.activity('a', phone, 'input');
  assert.equal(room.readOnly('a', legacy), true);
  assert.equal(legacy.closed, false);
});
