import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  LanChallenge, PAIRED_LAN_ENROLLMENT_WINDOW_MS, PAIRED_LAN_LEASE_MS, type LanEnrollment,
} from '@lucidity/shared/paired-lan-enrollment';
import { createError } from '../lib/errors.js';
import { createPairedLanEnrollmentControl, lanPairGeneration } from './pairedLanEnrollmentControl.js';

test('LAN enrollment requires both authenticated roles, the current pairing and compatible releases', async () => {
  const deviceRecord = randomUUID(), host = randomUUID(), attacker = randomUUID();
  let generation = lanPairGeneration(host, 'first');
  let now = Date.now(), enabled = false, registered = true, compatible = true;
  const app = createPairedLanEnrollmentControl({
    enabled: () => enabled,
    now: () => now,
    async authenticate(c, role) {
      const auth = c.req.header('authorization');
      if (role === 'client' && (auth === 'removed' || auth === 'unverified-removal'))
        throw createError('DEVICE_REVOKED', 'Removed device', 401);
      if (role === 'client' && auth === 'client') return { accountId: 'account', deviceRecord };
      if (role === 'client' && auth === 'another') return { accountId: 'account', deviceRecord: attacker };
      if (role === 'host' && auth === 'host') return { accountId: 'account', deviceRecord: host, generation };
    },
    async deviceRemoved(c, pair) {
      return c.req.header('authorization') === 'removed' && pair.deviceRecord === deviceRecord;
    },
    async pairing(accountId, record) {
      if (registered && accountId === 'account' && record === deviceRecord)
        return { host, generation, computerId: 'computer', deviceId: 'phone', clientRelease: 'app-1' };
    },
    compatibility: (_account, _computer, _device, release) => compatible && release === 'app-1'
      ? { protocol: 2, daemonRelease: 'daemon-1' } : undefined,
  });
  const request = (method: string, path: string, authorization: string, body?: unknown) =>
    app.request(path, { method, headers: { authorization, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
  const offer = { computerId: 'computer', release: 'app-1', publicKey: 'dGVzdA==', read: { settings: true } };
  assert.equal((await request('POST', '/', 'client', offer)).status, 404);
  enabled = true;
  assert.equal((await request('POST', '/', 'host', offer)).status, 403);
  assert.equal((await request('POST', '/', 'client', { ...offer, computerId: 'wrong' })).status, 403);
  assert.equal((await request('POST', '/', 'client', { ...offer, release: 'incorrect' })).status, 409);
  assert.equal((await request('POST', '/', 'client', { ...offer, read: { write: true } })).status, 400);
  const start = await request('POST', '/', 'client', offer);
  assert.equal(start.status, 201);
  assert.equal(start.headers.get('cache-control'), 'no-store');
  const challenge = LanChallenge.parse(await start.json());
  const path = '/requests/' + challenge.id;
  assert.equal(challenge.pair.peer.deviceId, 'phone');
  assert.equal((await request('POST', '/', 'client', offer)).status, 429);
  assert.equal((await request('GET', '/pending', 'host')).status, 204);
  const proof = { signature: 'dGVzdA==' };
  assert.equal((await request('PUT', path + '/proof', 'another', proof)).status, 403);
  assert.equal((await request('PUT', path + '/proof', 'client', proof)).status, 204);
  assert.equal((await request('PUT', path + '/proof', 'client', proof)).status, 409);
  assert.deepEqual(await (await request('GET', '/pending', 'host')).json(), { ...challenge, ...proof });
  const certificate = 'Y2VydA==';
  const result: LanEnrollment = {
    pair: challenge.pair, endpoint: { hostname: 'fixture.local', port: 8000 },
    anchor: certificate, client: certificate, server: certificate,
    lease: { id: randomUUID(), issuedAt: now, expiresAt: now + PAIRED_LAN_LEASE_MS, read: { settings: true } },
  };
  assert.equal((await request('PUT', path + '/result', 'client', result)).status, 403);
  assert.equal((await request('PUT', path + '/result', 'host',
    { ...result, lease: { ...result.lease, expiresAt: result.lease.expiresAt + 1 } })).status, 403);
  compatible = false;
  assert.equal((await request('PUT', path + '/result', 'host', result)).status, 403);
  compatible = true;
  assert.equal((await request('PUT', path + '/result', 'host', result)).status, 204);
  assert.deepEqual(await (await request('GET', path, 'client')).json(), result);
  assert.equal((await request('GET', path, 'another')).status, 403);
  now += PAIRED_LAN_ENROLLMENT_WINDOW_MS;
  assert.equal((await request('GET', path, 'client')).status, 403);
  assert.deepEqual(await (await request('POST', '/status', 'host', [result.pair])).json(), { revoked: [] });
  assert.equal((await request('POST', '/self', 'client', result.pair)).status, 204);
  for (const credential of ['missing', 'another']) {
    const response = await request('POST', '/self', credential, result.pair);
    assert.equal(response.status, 403);
    assert.equal(await response.text(), '');
  }
  const revoked = { code: 'PAIRED_LAN_REVOKED', deviceRecord, generation: result.pair.generation };
  const removed = await request('POST', '/self', 'removed', result.pair);
  assert.equal(removed.status, 401);
  assert.deepEqual(await removed.json(), revoked);
  app.onError((_error, c) => c.body(null, 401));
  const unverified = await request('POST', '/self', 'unverified-removal', result.pair);
  assert.equal(unverified.status, 401);
  assert.equal(await unverified.text(), '');
  registered = false;
  assert.deepEqual(await (await request('POST', '/status', 'host', [result.pair])).json(), { revoked: [{ deviceRecord, generation: result.pair.generation }] });
  registered = true;
  generation = lanPairGeneration(host, 'replacement');
  const replaced = await request('POST', '/self', 'client', result.pair);
  assert.equal(replaced.status, 403);
  assert.deepEqual(await replaced.json(), revoked);
  assert.deepEqual(await (await request('POST', '/status', 'host', [result.pair])).json(), { revoked: [{ deviceRecord, generation: result.pair.generation }] });
});
