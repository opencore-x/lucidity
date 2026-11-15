import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocketServer, type WebSocket } from 'ws';
import { connectUpdateControl } from './connection.js';
import type { UpdatePublish } from '@lucidity/shared';

async function fixture(t: TestContext) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  t.after(async () => {
    for (const socket of server.clients) socket.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const connections: { socket: WebSocket; url: string; auth: string | undefined; inbox: any[] }[] = [];
  server.on('connection', (socket, request) => {
    const peer = { socket, url: request.url!, auth: request.headers.authorization, inbox: [] as any[] };
    socket.on('message', (data) => peer.inbox.push(JSON.parse(data.toString())));
    connections.push(peer);
  });
  return { connections, apiUrl: `http://127.0.0.1:${address.port}` };
}
async function until(check: () => boolean) {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 5)); }
  assert.fail('Expected supervisor connection state');
}
const status: UpdatePublish = { type: 'update_status', protocol: 1,
  status: { protocol: 1, installedVersion: '0.9.5', phase: 'restarting', required: true }, devices: [] };

test('updater waits for server acknowledgement, filters reports and replays only latest status after reconnect', async (t) => {
  const f = await fixture(t), reports: unknown[] = [];
  let key = 'luc_pc_first';
  const connection = connectUpdateControl({ computerId: 'computer', credentials: () => ({ apiUrl: f.apiUrl, apiKey: key }),
    onClient: (client) => reports.push(client), retryMs: 20 });
  t.after(() => connection.stop());
  connection.publish(status);
  await until(() => f.connections.length === 1);
  const first = f.connections[0]!;
  assert.equal(first.auth, 'Bearer luc_pc_first');
  assert.equal(new URL(first.url, f.apiUrl).pathname, '/api/computer-updates');
  assert.equal(first.url.includes('luc_pc'), false);
  first.socket.send(JSON.stringify({ type: 'update_client', protocol: 1, deviceId: 'phone', releaseId: 'ios-v1' }));
  first.socket.send(JSON.stringify({ type: 'update_connected', protocol: 2 }));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(first.inbox.length, 0); assert.equal(reports.length, 0);
  first.socket.send(JSON.stringify({ type: 'update_connected', protocol: 1 }));
  await until(() => first.inbox.length === 1);
  assert.deepEqual(first.inbox[0], status);
  first.socket.send(JSON.stringify({ type: 'update_client', protocol: 1, deviceId: 'phone', releaseId: 'ios-v1', command: 'install' }));
  first.socket.send(JSON.stringify({ type: 'update_client', protocol: 1, deviceId: 'phone', releaseId: 'ios-v1' }));
  await until(() => reports.length === 1);
  assert.deepEqual(reports, [{ deviceId: 'phone', releaseId: 'ios-v1' }]);
  key = 'luc_pc_rotated';
  const next = { ...status, status: { ...status.status, phase: 'verifying' as const } };
  first.socket.terminate(); connection.publish(next);
  await until(() => f.connections.length === 2);
  const second = f.connections[1]!;
  assert.equal(second.auth, 'Bearer luc_pc_rotated');
  assert.equal(second.inbox.length, 0);
  second.socket.send(JSON.stringify({ type: 'update_connected', protocol: 1 }));
  await until(() => second.inbox.length === 1);
  assert.deepEqual(second.inbox, [next]);
  connection.stop();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(f.connections.length, 2);
});

test('missing local credentials retry without opening a socket and stop cancels that retry', async (t) => {
  const f = await fixture(t);
  let attempts = 0;
  const connection = connectUpdateControl({ computerId: 'computer', credentials: () => {
    attempts++; throw new Error('Config temporarily unavailable');
  }, onClient: () => assert.fail('No authenticated connection'), retryMs: 10 });
  t.after(() => connection.stop());
  await until(() => attempts >= 2); connection.stop();
  const stoppedAt = attempts;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(attempts, stoppedAt); assert.equal(f.connections.length, 0);
});

test('Doctor reconnect binds authenticated identity and never republishes another account repair', async t => {
  const f = await fixture(t), bindings: unknown[] = [], repairs: unknown[] = [];
  const request = { type: 'doctor_ensure', protocol: 1, id: '01900000-0000-7000-8000-000000000001',
    computerId: 'computer', accountId: 'first', deviceId: 'desktop', releaseId: 'desktop-v1', capability: 'shell-commands' } as const;
  const connection = connectUpdateControl({ computerId: 'computer', credentials: () => ({ apiUrl: f.apiUrl, apiKey: 'luc_fixture' }),
    onClient() {}, onBinding: value => bindings.push(value), onDoctor: value => repairs.push(value), retryMs: 10 });
  t.after(() => connection.stop());
  connection.publish({ ...status, doctor: [{ ...request, phase: 'preparing' }] });
  await until(() => f.connections.length === 1);
  const first = f.connections[0]!;
  assert.equal(new URL(first.url, f.apiUrl).searchParams.get('doctor'), '1');
  first.socket.send(JSON.stringify(request));
  first.socket.send(JSON.stringify({ type: 'update_connected', protocol: 1, accountId: 'first', computerId: 'computer' }));
  await until(() => first.inbox.length === 1);
  assert.equal(repairs.length, 0);
  first.socket.send(JSON.stringify(request));
  await until(() => repairs.length === 1);
  assert.deepEqual(bindings.at(-1), { accountId: 'first', computerId: 'computer' });
  assert.equal(first.inbox[0].doctor.length, 1);
  first.socket.terminate();
  await until(() => f.connections.length === 2);
  assert.equal(bindings.at(-1), undefined);
  const second = f.connections[1]!;
  second.socket.send(JSON.stringify({ type: 'update_connected', protocol: 1, accountId: 'second', computerId: 'computer' }));
  await until(() => second.inbox.length === 1);
  assert.deepEqual(second.inbox[0].doctor, []);
  connection.stop();
  assert.equal(bindings.at(-1), undefined);
});
