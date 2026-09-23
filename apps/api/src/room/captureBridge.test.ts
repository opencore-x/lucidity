import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CaptureBridge } from './captureBridge.js';
import { RoomRegistry } from './registry.js';

const input = () => ({
  kind: 'voice-capture' as const,
  captureId: randomUUID(),
  credentialId: randomUUID(),
  audio: { format: 'm4a' as const, base64: 'AQ==' },
});
test('HTTP capture is correlated by account and leaves the controlling phone connected', async () => {
  const registry = new RoomRegistry();
  const bridge = new CaptureBridge(registry, 1000);
  const frames: string[] = [];
  const phone = {
    send() {},
    close() {
      throw new Error('Must not evict phone');
    },
  };
  registry.join('alice', 'phone', phone, { deviceId: 'phone' });
  registry.join(
    'alice',
    'daemon',
    { send: (f) => frames.push(String(f)), close() {} },
    { deviceId: 'mac' },
  );
  const request = input();
  const result = bridge.request('alice', 'mac', 'phone', request);
  const id = JSON.parse(frames[0]!).id;
  const frame = JSON.stringify({
    requestId: id,
    kind: 'voice-capture',
    receipt: {
      captureId: request.captureId,
      state: 'queued',
      updatedAt: new Date().toISOString(),
    },
  });
  assert.equal(bridge.receive('bob', frame), false);
  assert.equal(
    bridge.receive(
      'alice',
      JSON.stringify({
        ...JSON.parse(frame),
        receipt: { ...JSON.parse(frame).receipt, captureId: randomUUID() },
      }),
    ),
    true,
  );
  // A valid but unrelated receipt must not complete this request.
  assert.equal(bridge.receive('alice', frame), true);
  assert.equal((await result)?.captureId, request.captureId);
  assert.equal(registry.peer('alice', 'phone'), phone);
});
test('offline computers, different computer identity and other controllers cannot receive commands', async () => {
  const registry = new RoomRegistry();
  const bridge = new CaptureBridge(registry);
  await assert.rejects(
    bridge.request('alice', 'mac', 'phone', input()),
    /offline/,
  );
  registry.join(
    'alice',
    'daemon',
    {
      send() {
        throw new Error('Must not send');
      },
      close() {},
    },
    { deviceId: 'other-mac' },
  );
  await assert.rejects(
    bridge.request('alice', 'mac', 'phone', input()),
    /reconnect/,
  );
  registry.join(
    'alice',
    'phone',
    { send() {}, close() {} },
    { deviceId: 'other-phone' },
  );
  await assert.rejects(
    bridge.request('alice', 'other-mac', 'phone', input()),
    /Another device/,
  );
});
test('a lost acceptance times out without replaying or interpreting a malformed receipt', async () => {
  const registry = new RoomRegistry();
  const bridge = new CaptureBridge(registry, 15);
  const frames: string[] = [];
  registry.join(
    'alice',
    'daemon',
    { send: (f) => frames.push(String(f)), close() {} },
    { deviceId: 'mac' },
  );
  const promise = bridge.request('alice', 'mac', 'phone', input());
  bridge.receive(
    'alice',
    JSON.stringify({
      requestId: JSON.parse(frames[0]!).id,
      kind: 'voice-capture',
      receipt: { state: 'done' },
    }),
  );
  await assert.rejects(promise, /Retry this same recording/);
  assert.equal(frames.length, 1);
});
