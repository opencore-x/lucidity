import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { RelayCodeControllerState } from '@lucidity/shared';
import { DROPPED_CONTROLLER_MS, RelayCodeControllerPublisher } from './codeController.js';
import { disconnectDevice } from './deviceSockets.js';
import { RoomRegistry, type PeerSocket } from './registry.js';

const account = 'account', computerId = 'mac', version = '1.0.0', protocol = 1;

function relay() {
  let clock = 1_000;
  const rooms = new RoomRegistry({ now: () => clock });
  const releases = new Set(['desktop-release', 'phone-release']);
  const publisher = new RelayCodeControllerPublisher(rooms, (_, __, access) => releases.has(access.releaseId!), () => clock);
  const told: RelayCodeControllerState[] = [];
  const socket = (send: (data: string) => void = () => {}): PeerSocket => ({ send: data => send(String(data)), close() {} });
  const device = (name: string) => ({ name, principal: `${name}-${randomUUID()}`, installationId: randomUUID(),
    group: randomUUID(), releaseId: `${name}-release` });
  let host: PeerSocket;
  const computer = (next = version) => {
    host = socket(data => told.push(JSON.parse(data) as RelayCodeControllerState));
    rooms.join(account, 'daemon', host, { principal: 'computer', deviceId: computerId });
    publisher.attach(account, host, { computerId, protocol, version: next, nonce: randomUUID() });
    return host;
  };
  const connect = (who: ReturnType<typeof device>) => {
    const peer = socket();
    publisher.registerAccess(peer, { deviceId: who.group, installationId: who.installationId, releaseId: who.releaseId });
    rooms.join(account, 'phone', peer, { principal: who.principal, deviceId: who.installationId, automaticControl: true, observe: true });
    publisher.publish(account);
    return peer;
  };
  const close = (peer: PeerSocket, code: number) => {
    rooms.leave(account, 'phone', peer);
    publisher.dropped(account, peer, code);
    publisher.publish(account);
  };
  const input = (peer: PeerSocket) => { rooms.activity(account, peer, 'input'); publisher.publish(account); };
  return {
    rooms, publisher, releases, computer, connect, close, input,
    /** Connects and acts, which is what takes control. */
    holds(who: ReturnType<typeof device>) { const peer = connect(who); input(peer); return peer; },
    desktop: device('desktop'), phone: device('phone'),
    computerLost: () => rooms.leave(account, 'daemon', host),
    /** What the computer was last told, with the heartbeat that renews it. */
    holder() { publisher.publish(account, true); return told.at(-1)!.controller; },
    advance: (ms: number) => { clock += ms; },
  };
}

test('a lost link keeps the holder, under the same generation, for a bounded time', () => {
  const r = relay();
  r.computer();
  const link = r.holds(r.desktop);
  const before = r.holder()!;
  assert.equal(before.deviceId, r.desktop.group);
  r.close(link, 1006);
  assert.deepEqual([r.holder()?.deviceId, r.holder()?.generation], [before.deviceId, before.generation]);
  r.advance(DROPPED_CONTROLLER_MS - 1);
  assert.equal(r.holder()?.deviceId, before.deviceId);
  r.advance(1);
  assert.equal(r.holder(), null);
});

test('a closed or signed-out socket ends control at once', () => {
  for (const code of [1000, 1001, 1005, 4401, 4409]) {
    const r = relay();
    r.computer();
    r.close(r.holds(r.desktop), code);
    assert.equal(r.holder(), null, `close code ${code}`);
  }
});

test('the same sign-in returns under the same generation', () => {
  const r = relay();
  r.computer();
  const link = r.holds(r.desktop);
  const { generation } = r.holder()!;
  r.close(link, 1006);
  const again = r.holds(r.desktop);
  assert.equal(r.holder()?.generation, generation);
  r.close(again, 1006);
  r.holds({ ...r.desktop, principal: 'a later sign-in' });
  assert.notEqual(r.holder()?.generation, generation);
});

test('another device taking control replaces a dropped holder', () => {
  const r = relay();
  r.computer();
  r.close(r.holds(r.desktop), 1006);
  const phone = r.connect(r.phone);
  assert.equal(r.holder()?.deviceId, r.desktop.group, 'connecting is not taking control');
  r.input(phone);
  assert.equal(r.holder()?.deviceId, r.phone.group);
  r.close(phone, 1000);
  assert.equal(r.holder(), null, 'the earlier holder does not come back');
});

test('a takeover while the computer is away is not forgotten', () => {
  const r = relay();
  r.computer();
  const desktop = r.holds(r.desktop);
  const phone = r.connect(r.phone);
  r.computerLost();
  r.input(phone);
  r.close(phone, 1006);
  r.close(desktop, 1006);
  r.computer();
  assert.notEqual(r.holder()?.deviceId, r.desktop.group);
});

test('the computer reconnecting is told the dropped holder again', () => {
  const r = relay();
  r.computer();
  const link = r.holds(r.desktop);
  const { generation } = r.holder()!;
  r.computerLost();
  r.close(link, 1006);
  r.computer();
  assert.equal(r.holder()?.generation, generation);
});

test('removing the device ends control, whether it is connected or dropped', () => {
  for (const dropped of [false, true]) {
    const r = relay();
    r.computer();
    const link = r.holds(r.desktop);
    if (dropped) r.close(link, 1006);
    disconnectDevice(r.desktop.principal);
    assert.equal(r.holder(), null);
    // Its socket then ends without a goodbye, which must not bring it back.
    if (!dropped) r.close(link, 1006);
    assert.equal(r.holder(), null);
  }
});

test('unpairing, a changed runtime and a withdrawn release end control', () => {
  const unpaired = relay();
  const host = unpaired.computer();
  unpaired.close(unpaired.holds(unpaired.desktop), 1006);
  unpaired.publisher.detach(account, host);
  unpaired.computerLost();
  unpaired.computer();
  assert.equal(unpaired.holder(), null);

  const deleted = relay();
  deleted.computer();
  deleted.close(deleted.holds(deleted.desktop), 1006);
  deleted.publisher.forget(account);
  assert.equal(deleted.holder(), null);

  const updated = relay();
  updated.computer();
  updated.close(updated.holds(updated.desktop), 1006);
  updated.computerLost();
  updated.computer('2.0.0');
  assert.equal(updated.holder(), null);

  const withdrawn = relay();
  withdrawn.computer();
  withdrawn.close(withdrawn.holds(withdrawn.desktop), 1006);
  withdrawn.releases.delete(withdrawn.desktop.releaseId);
  assert.equal(withdrawn.holder(), null);
});

test('a dropped holder that returns to watch and signs out ends control', () => {
  const r = relay();
  r.computer();
  r.close(r.holds(r.desktop), 1006);
  const watching = r.connect(r.desktop);
  assert.equal(r.holder()?.deviceId, r.desktop.group);
  r.close(watching, 1000);
  assert.equal(r.holder(), null);
});
