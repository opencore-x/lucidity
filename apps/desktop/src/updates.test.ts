import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { DesktopUpdates, desktopCompatibility } from './updates.js';
import type { UpdatePhoneState } from '@lucidity/shared';
const ready: UpdatePhoneState = { type: 'update_state', protocol: 1, connected: true, computerId: 'host',
  status: { protocol: 1, installedVersion: '0.9.6', phase: 'current', required: false },
  device: { deviceId: 'desktop', releaseId: 'macos-build', state: 'ready', protocol: 1 } };
async function until(condition: () => boolean) {
  for (let i = 0; i < 200; i++) { if (condition()) return; await new Promise((resolve) => setTimeout(resolve, 5)); }
  assert.fail('Update fixture did not reach the expected state');
}
test('compatibility needs the exact paired computer, published build and protocol', () => {
  assert.equal(desktopCompatibility(true, 'macos-build', 'host', 1, null).phase, 'checking');
  assert.equal(desktopCompatibility(true, 'macos-build', 'host', 2, ready).phase, 'blocked');
  assert.equal(desktopCompatibility(true, 'macos-build', 'host', 1, { ...ready, status: { ...ready.status!, phase: 'verifying' } }).phase, 'updating');
  assert.equal(desktopCompatibility(false, undefined, undefined, undefined, null).ready, true);
  assert.equal(desktopCompatibility(true, undefined, 'host', 1, ready).ready, false);
  assert.equal(desktopCompatibility(true, 'macos-build', 'other', 1, ready).ready, false);
  assert.equal(desktopCompatibility(true, 'macos-build', 'host', 2, ready).ready, false);
  assert.equal(desktopCompatibility(true, 'macos-build', 'host', 1, ready).ready, true);
  for (const state of ['unknown_release', 'update_app', 'update_computer'] as const)
    assert.equal(desktopCompatibility(true, 'macos-build', 'host', 1, { ...ready, device: { ...ready.device!, state } }).ready, false);
  for (const phase of ['waiting_for_work', 'restarting', 'verifying'] as const)
    assert.equal(desktopCompatibility(true, 'macos-build', 'host', 1, { ...ready, status: { ...ready.status!, phase } }).ready, false);
});
test('update transport reconnects with only its build identity and clears stale authorization', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address(); if (typeof address === 'string' || !address) throw new Error('No port');
  const requests: unknown[] = []; let connections = 0;
  server.on('connection', (socket, request) => {
    connections++;
    assert.equal(request.headers.authorization, 'Bearer luc_pc_fixture');
    assert.equal(new URL(request.url!, 'http://fixture').searchParams.get('role'), 'phone');
    socket.on('message', (data) => requests.push(JSON.parse(data.toString())));
    socket.send(JSON.stringify(ready));
  });
  const client = new DesktopUpdates({ apiUrl: `http://127.0.0.1:${address.port}`, credential: 'luc_pc_fixture',
    deviceId: 'desktop', releaseId: 'macos-build', retryMs: 5, changed() {} });
  try {
    client.start(); await until(() => !!client.state && requests.length === 1);
    const current = client.state;
    for (const socket of server.clients) socket.send(JSON.stringify({ ...ready, device: { ...ready.device, releaseId: 'other-build', state: 'update_app' } }));
    await new Promise((resolve) => setTimeout(resolve, 20)); assert.equal(client.state, current);
    for (const socket of server.clients) socket.terminate();
    await until(() => connections === 2 && requests.length === 2 && client.state !== null);
    assert.deepEqual(requests, Array.from({ length: 2 }, () => ({ type: 'update_client', protocol: 1, releaseId: 'macos-build' })));
    for (const socket of server.clients) socket.close(4401, 'Credential revoked');
    await until(() => client.state === null); await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(connections, 2);
    assert.equal(client.signInRequired, true);
  } finally { client.close(); for (const socket of server.clients) socket.terminate(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});

test('Doctor sends only a validated capability request to a negotiated matching computer', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const requests: unknown[] = [];
  server.on('connection', (socket, request) => {
    assert.equal(new URL(request.url!, 'http://fixture').searchParams.get('doctor'), '1');
    socket.on('message', data => requests.push(JSON.parse(data.toString())));
    socket.send(JSON.stringify(ready));
  });
  const client = new DesktopUpdates({ apiUrl: `http://127.0.0.1:${address.port}`, credential: 'luc_fixture',
    deviceId: 'desktop', releaseId: 'macos-build', changed() {} });
  const request = { type: 'doctor_ensure', protocol: 1, id: '01900000-0000-7000-8000-000000000001', computerId: 'host', capability: 'shell-commands' } as const;
  try {
    client.start(); await until(() => !!client.state && requests.length === 1);
    assert.throws(() => client.ensure(request), /does not support/);
    for (const socket of server.clients) socket.send(JSON.stringify({ ...ready, doctorAvailable: true }));
    await until(() => client.state?.doctorAvailable === true);
    assert.throws(() => client.ensure({ ...request, computerId: 'another' }), /computer changed/);
    assert.throws(() => client.ensure({ ...request, command: 'install anything' } as typeof request));
    client.ensure(request); await until(() => requests.length === 2);
    assert.deepEqual(requests[1], request);
    client.close(); client.ensure(request);
    assert.equal(requests.length, 2);
  } finally { client.close(); for (const socket of server.clients) socket.terminate(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
