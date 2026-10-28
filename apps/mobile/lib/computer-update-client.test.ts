import test from 'node:test';
import assert from 'node:assert/strict';
import { ComputerUpdateClient, type ComputerUpdateSnapshot } from './computer-update-client';

class FakeSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  sent: unknown[] = [];
  closed = false;
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  close() { this.closed = true; this.onclose?.(); }
  message(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const state = { type: 'update_state', protocol: 1, connected: true, computerId: 'computer',
  status: { protocol: 1, installedVersion: '0.9.5', phase: 'restarting', required: true },
  device: { deviceId: 'phone', releaseId: 'ios-build-1', state: 'update_computer', protocol: null } };

test('update progress uses its own connection and rejects mismatched device state', async (t) => {
  const sockets: FakeSocket[] = [], states: ComputerUpdateSnapshot[] = [];
  const client = new ComputerUpdateClient({ apiUrl: 'https://api.example.com', deviceId: 'phone', releaseId: 'ios-build-1',
    getToken: async () => 'jwt', onState: (value) => states.push(value), socketFactory: (url, token) => {
      assert.equal(new URL(url).pathname, '/api/computer-updates'); assert.equal(token, 'jwt');
      const socket = new FakeSocket(); sockets.push(socket); return socket as never;
    } });
  t.after(() => client.close()); client.setForeground(true); await tick();
  const socket = sockets[0]!; socket.onopen?.();
  assert.deepEqual(socket.sent, [{ type: 'update_client', protocol: 1, releaseId: 'ios-build-1' }]);
  assert.equal(states.at(-1)?.connection, 'connecting');
  socket.message({ ...state, device: { ...state.device, deviceId: 'another-phone' } });
  assert.equal(states.at(-1)?.connection, 'connecting');
  socket.message(state); assert.equal(states.at(-1)?.remote?.status?.phase, 'restarting');
  client.setForeground(false); assert.equal(socket.closed, true);
  const count = states.length;
  socket.message({ ...state, status: { ...state.status, phase: 'current' } });
  assert.equal(states.length, count);
  client.setForeground(true); await tick();
  assert.equal(sockets.length, 2);
  sockets[1]!.onopen?.(); sockets[1]!.message({ ...state, status: { ...state.status, phase: 'current' } });
  assert.equal(states.at(-1)?.remote?.status?.phase, 'current');
});

test('sign-out while awaiting a token cannot open a socket for the old account', async () => {
  let resolve!: (token: string) => void;
  const client = new ComputerUpdateClient({ apiUrl: 'https://api.example.com', deviceId: 'phone', releaseId: null,
    getToken: () => new Promise((done) => { resolve = done; }), onState: () => {},
    socketFactory: () => assert.fail('Old account opened a connection') });
  client.setForeground(true); client.close(); resolve('late-token'); await tick();
});

test('retry gets a fresh token and development observers never invent a release ID', async (t) => {
  const sockets: FakeSocket[] = [], tokens: string[] = [];
  let token = 'first';
  const client = new ComputerUpdateClient({ apiUrl: 'https://api.example.com', deviceId: 'phone', releaseId: null,
    getToken: async () => token, onState: () => {}, retryMs: 1,
    socketFactory: (_url, credential) => { tokens.push(credential); const socket = new FakeSocket(); sockets.push(socket); return socket as never; } });
  t.after(() => client.close()); client.setForeground(true); await tick();
  sockets[0]!.onopen?.(); assert.deepEqual(sockets[0]!.sent, []);
  token = 'renewed'; sockets[0]!.close();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(tokens, ['first', 'renewed']);
  client.close();
});
