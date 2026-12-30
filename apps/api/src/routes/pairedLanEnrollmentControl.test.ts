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

test('a write offer reaches only an agent that reads them, with the control identity named here', async () => {
  const deviceRecord = randomUUID(), host = randomUUID(), group = randomUUID();
  const generation = lanPairGeneration(host, 'first');
  let now = Date.now(), writes = true, controller = group;
  const app = createPairedLanEnrollmentControl({
    enabled: () => true, writes: () => writes, now: () => now,
    async authenticate(c, role) {
      if (c.req.header('authorization') === role) return role === 'client' ? { accountId: 'account', deviceRecord }
        : { accountId: 'account', deviceRecord: host, generation };
    },
    async pairing() {
      return { host, generation, computerId: 'computer', deviceId: 'phone', controllerDeviceId: controller,
        clientRelease: 'app-1' };
    },
    compatibility: () => ({ protocol: 2, daemonRelease: 'daemon-1' }),
  });
  const request = (method: string, path: string, authorization: string, body?: unknown) =>
    app.request(path, { method, headers: { authorization, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
  const write = { worktrees: [{ repoId: 'fixture/repo', workerId: '01900000-0000-7000-8000-000000000001' }] };
  const offer = { computerId: 'computer', release: 'app-1', publicKey: 'dGVzdA==', read: { settings: true }, write };
  const poll = (query = '') => request('GET', '/pending' + query, 'host');
  async function offered() {
    now += PAIRED_LAN_ENROLLMENT_WINDOW_MS;
    const response = await request('POST', '/', 'client', offer);
    assert.equal(response.status, 201);
    return LanChallenge.parse(await response.json());
  }
  const readOnly = (challenge: LanChallenge) => {
    assert.equal(challenge.offer.write, undefined);
    assert.equal(challenge.controllerDeviceId, undefined);
  };

  // No poll yet, then a poll from an agent that predates writes, then one that has gone quiet.
  readOnly(await offered());
  await poll();
  readOnly(await offered());
  await poll('?write=1');
  readOnly(await offered());

  now += PAIRED_LAN_ENROLLMENT_WINDOW_MS;
  await poll('?write=1');
  const start = await request('POST', '/', 'client', offer);
  const challenge = LanChallenge.parse(await start.json());
  assert.deepEqual(challenge.offer.write, write);
  assert.equal(challenge.controllerDeviceId, group);
  const path = '/requests/' + challenge.id;
  assert.equal((await request('PUT', path + '/proof', 'client', { signature: 'dGVzdA==' })).status, 204);
  // An agent rolled back since the offer is not handed something it cannot parse.
  assert.equal((await poll()).status, 204);
  assert.equal((await poll('?write=1')).status, 200);

  const certificate = 'Y2VydA==';
  const lease = { id: challenge.id, issuedAt: challenge.issuedAt, expiresAt: challenge.issuedAt + PAIRED_LAN_LEASE_MS,
    read: offer.read as LanEnrollment['lease']['read'] };
  const result = (value: LanEnrollment['lease']) => request('PUT', path + '/result', 'host', { pair: challenge.pair,
    endpoint: { hostname: 'fixture.local', port: 8000 }, anchor: certificate, client: certificate, server: certificate, lease: value });
  const wider = { worktrees: [...write.worktrees, { repoId: 'fixture/repo', workerId: '01900000-0000-7000-8000-000000000002' }] };
  assert.equal((await result({ ...lease, write: wider })).status, 403);
  controller = randomUUID();
  assert.equal((await result({ ...lease, write })).status, 403);
  controller = group;
  writes = false;
  assert.equal((await result({ ...lease, write })).status, 403);
  writes = true;
  assert.equal((await result({ ...lease, write })).status, 204);
  await poll('?write=1');
  writes = false;
  readOnly(await offered());
});
