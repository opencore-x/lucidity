import test from 'node:test';
import assert from 'node:assert/strict';
import { AccountDevicesClient, DeviceRemovedError } from './accountDevices.js';

test('device management authenticates in main and never follows redirects', async () => {
  const seen: string[] = [];
  const client = new AccountDevicesClient('https://api.example.test', () => 'private-key', async (url, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer private-key');
    assert.equal(headers.get('X-Lucidity-Installation-Proof'), init?.method === 'PUT' ? 'a'.repeat(64) : null);
    assert.equal(headers.get('X-Lucidity-Local-Computer-Proof'), init?.method === 'PUT' ? 'b'.repeat(64) : null);
    assert.doesNotMatch(String(url) + String(init?.body), /a{64}|b{64}/);
    assert.equal(init?.redirect, 'error');
    seen.push(`${init?.method} ${new URL(String(url)).pathname}`);
    return init?.method === 'GET' ? Response.json({ devices: [], newDevices: [] }) : new Response(null, { status: 204 });
  });
  await client.register({ name: 'Mac mini', kind: 'desktop', installationId: 'desktop', localComputerId: 'agent' }, 'a'.repeat(64), 'b'.repeat(64));
  await client.list(); await client.rename('one', 'Travel iPad'); await client.remove('one');
  assert.deepEqual(seen, ['PUT /api/devices/current', 'GET /api/devices', 'PATCH /api/devices/one', 'DELETE /api/devices/one']);
});
test('account switching discards a late device response', async () => {
  let credential = 'alice';
  const client = new AccountDevicesClient('https://api.example.test', () => credential, async () => {
    credential = 'bob'; return Response.json({ devices: [], newDevices: [] });
  });
  await assert.rejects(client.list(), /account changed/);
});
test('only an explicit revocation response marks the current device removed', async () => {
  const revoked = new AccountDevicesClient('https://api.example.test', () => 'alice', async () => Response.json({ code: 'DEVICE_REVOKED' }, { status: 401 }));
  await assert.rejects(revoked.list(), DeviceRemovedError);
  const unavailable = new AccountDevicesClient('https://api.example.test', () => 'alice', async () => Response.json({ error: 'Offline' }, { status: 503 }));
  await assert.rejects(unavailable.list(), error => error instanceof Error && !(error instanceof DeviceRemovedError));
});
