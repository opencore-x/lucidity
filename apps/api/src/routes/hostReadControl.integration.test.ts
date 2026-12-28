import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import {
  DEVICE_INSTALLATION_PROOF_HEADER, DEVICE_LOCAL_COMPUTER_PROOF_HEADER,
  HOST_READ_CONTROL_MS, HOST_READ_CONTROL_PATH, HOST_WRITE_CONTROL_PATH, HostReadEvidenceSchema, HostWriteEvidenceSchema, SAME_HOST_MAIN_FEATURE,
  type ComputerRuntime, type UpdatePublish,
} from '@lucidity/shared';
import { LanChallenge, PAIRED_LAN_ENROLLMENT_PATH } from '@lucidity/shared/paired-lan-enrollment';
import { uuidv7 } from 'uuidv7';
import { WebSocket } from 'ws';
import { ALICE, hasDb, resetDatabase, setTestEnv } from '../test/harness.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const desktopKey = 'luc_pc_' + 'a'.repeat(48);
const accessKey = 'luc_pc_' + 'b'.repeat(48);
const desktopProof = 'c'.repeat(64);
const hostProof = 'd'.repeat(64);
const computerId = 'fixture-computer';
const deviceId = 'fixture-desktop';
const release = 'fixture-desktop-release';
const version = '1.2.3';
const offer = { release, tokenDigest: hash('fixture-host-read-token') };
const runtime: ComputerRuntime = {
  protocol: 1, appVersion: version, managedUpdates: 1, features: [], permissions: [],
  providers: { claude: { auth: 'unknown', allowance: 'unknown' }, codex: { auth: 'unknown', allowance: 'unknown' } },
  defaults: { chat: 'claude', code: 'codex' },
};

test('mounted host-read control checks registered devices, live compatibility and pairing', {
  skip: !hasDb && 'set TEST_DATABASE_URL to a disposable database',
  timeout: 30_000,
}, async t => {
  setTestEnv();
  const flag = process.env.LUCIDITY_HOST_READ_CONTROL;
  delete process.env.LUCIDITY_HOST_READ_CONTROL;
  t.after(() => {
    if (flag === undefined) delete process.env.LUCIDITY_HOST_READ_CONTROL;
    else process.env.LUCIDITY_HOST_READ_CONTROL = flag;
  });
  const { db } = await import('../lib/db.js');
  const { accountDevices, computerCredentials, eq } = await import('@lucidity/db');
  await resetDatabase(db as unknown as { execute(sql: string): Promise<unknown> });
  // Seed the authenticated sign-ins after approval. Registration and host pairing use the mounted API.
  await db.insert(computerCredentials).values([
    { id: uuidv7(), userId: ALICE.id, keyHash: hash(desktopKey), name: 'Fixture Desktop', desktop: true },
    { id: uuidv7(), userId: ALICE.id, keyHash: hash(accessKey), name: 'Fixture access' },
  ]);
  const { createApp } = await import('../app.js');
  const room = await import('../room/index.js');
  const { app, injectWebSocket } = createApp();
  const peers: WebSocket[] = [];
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  injectWebSocket(server);
  t.after(async () => {
    for (const peer of peers) peer.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;

  const proofs = { [DEVICE_INSTALLATION_PROOF_HEADER]: desktopProof, [DEVICE_LOCAL_COMPUTER_PROOF_HEADER]: hostProof };
  const request = (method: string, path: string, key?: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method, headers: {
      ...(key && { Authorization: 'Bearer ' + key }), 'Content-Type': 'application/json', ...headers,
    }, body: body === undefined ? undefined : JSON.stringify(body) });
  const submit = (key = desktopKey, headers: Record<string, string> = proofs, body = offer) =>
    request('POST', HOST_READ_CONTROL_PATH, key, body, headers);
  const poll = (key: string) => request('GET', HOST_READ_CONTROL_PATH, key);
  async function empty(response: Response, status: number) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(await response.text(), '');
  }
  async function read(key: string) {
    const response = await poll(key);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    return HostReadEvidenceSchema.parse(await response.json());
  }
  async function pair(key: string, previous?: string) {
    const begin = await request('POST', '/api/auth/computers/begin', undefined, {
      name: 'Fixture computer', secretHash: hash('fixture-pairing-secret'), keyHash: hash(key),
      setup: { accountId: ALICE.id, computerId },
    });
    assert.equal(begin.status, 201);
    const { code } = await begin.json() as { code: string };
    const response = await request('POST', '/api/computer-setup/switch', desktopKey, {
      code, expectedComputerId: previous ? computerId : null, expectedPairedAt: previous,
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { computerId: string; pairedAt: string };
    assert.equal(result.computerId, computerId);
    return result.pairedAt;
  }
  function connect(path: string, key: string, headers: Record<string, string> = {}) {
    const peer = new WebSocket(`ws://127.0.0.1:${port}${path}`, {
      headers: { Authorization: 'Bearer ' + key, ...headers },
    });
    peers.push(peer);
    return peer;
  }
  async function hello(daemon: WebSocket, next: ComputerRuntime) {
    daemon.send(JSON.stringify({ type: 'computer_hello', id: computerId, name: 'Fixture computer', runtime: next }));
    for (let i = 0; i < 100; i++) {
      const live = room.hostReadRuntime?.(ALICE.id, computerId);
      if (live?.appVersion === next.appVersion && live?.protocol === next.protocol &&
          live.features.join() === next.features.join()) return;
      await delay(10);
    }
    assert.fail('Expected the daemon runtime after host registration');
  }
  async function connectHost(key: string) {
    const daemon = connect('/api/room?role=daemon&device=' + computerId, key, {
      [DEVICE_INSTALLATION_PROOF_HEADER]: hostProof,
    });
    await once(daemon, 'open');
    await hello(daemon, runtime);
    const supervisor = connect('/api/computer-updates?role=supervisor&protocol=1&device=' + computerId, key);
    const [frame] = await once(supervisor, 'message', { signal: AbortSignal.timeout(2_000) });
    assert.deepEqual(JSON.parse(String(frame)), { type: 'update_connected', protocol: 1 });
    return { daemon, supervisor };
  }
  async function publish(supervisor: WebSocket, protocol: number, installedVersion = version) {
    const frame: UpdatePublish = { type: 'update_status', protocol: 1,
      status: { protocol: 1, phase: 'current', required: false, installedVersion },
      devices: [{ deviceId, releaseId: release, state: 'ready', protocol }],
    };
    const ack = once(supervisor, 'message', { signal: AbortSignal.timeout(2_000) });
    supervisor.send(JSON.stringify(frame));
    supervisor.send(JSON.stringify({ t: 'ka' }));
    assert.deepEqual(JSON.parse(String((await ack)[0])), { t: 'kb' });
  }

  await empty(await submit(), 404);
  await empty(await poll(desktopKey), 404);
  process.env.LUCIDITY_HOST_READ_CONTROL = '1';
  await empty(await submit(), 403);
  const hostKey = 'luc_pc_' + 'e'.repeat(48);
  const pairedAt = await pair(hostKey);
  await empty(await poll(hostKey), 403);
  const { daemon, supervisor } = await connectHost(hostKey);
  // The process has just started, so an offer from before a restart could still be live.
  await empty(await poll(hostKey), 503);

  const registration = await request('PUT', '/api/devices/current', desktopKey, {
    name: 'Fixture Desktop', kind: 'desktop', installationId: deviceId, localComputerId: computerId, appVersion: release,
  }, proofs);
  assert.equal(registration.status, 200);
  const { id: desktopRow } = await registration.json() as { id: string };
  // No status from the updater yet, which is not a refusal. A wrong proof still is.
  await empty(await submit(), 503);
  await empty(await submit(desktopKey, { ...proofs, [DEVICE_INSTALLATION_PROOF_HEADER]: hostProof }), 403);
  await publish(supervisor, runtime.protocol);
  await empty(await submit(ALICE.key), 403);
  await empty(await submit(hostKey), 403);
  await empty(await submit(accessKey), 403);
  await empty(await submit(desktopKey, {}), 403);
  await empty(await submit(desktopKey, { [DEVICE_INSTALLATION_PROOF_HEADER]: desktopProof }), 403);
  await empty(await submit(desktopKey, { [DEVICE_LOCAL_COMPUTER_PROOF_HEADER]: hostProof }), 403);
  await empty(await submit(desktopKey, { ...proofs, [DEVICE_INSTALLATION_PROOF_HEADER]: hostProof }), 403);
  await empty(await submit(desktopKey, { ...proofs, [DEVICE_LOCAL_COMPUTER_PROOF_HEADER]: desktopProof }), 403);
  // The updater has given no verdict for this release.
  await empty(await submit(desktopKey, proofs, { ...offer, release: 'other-release' }), 503);
  await empty(await poll(desktopKey), 403);
  await empty(await submit(), 202);
  const first = await read(hostKey);
  const { id, issuedAt, expiresAt, ...binding } = first;
  assert.deepEqual(binding, {
    ...offer, accountId: ALICE.id, deviceId, desktop: hash(desktopKey), desktopProof: hash(desktopProof),
    computerId, host: hash(hostKey), hostProof: hash(hostProof), pairedAt,
    version: runtime.appVersion, protocol: runtime.protocol,
  });
  assert.equal(expiresAt - issuedAt, HOST_READ_CONTROL_MS);

  // Writing is a separate grant with its own switch, offers and evidence.
  const writeFlag = process.env.LUCIDITY_HOST_WRITE_CONTROL;
  delete process.env.LUCIDITY_HOST_WRITE_CONTROL;
  t.after(() => {
    if (writeFlag === undefined) delete process.env.LUCIDITY_HOST_WRITE_CONTROL;
    else process.env.LUCIDITY_HOST_WRITE_CONTROL = writeFlag;
  });
  const worktrees = [{ repoId: 'fixture/repo', workerId: uuidv7() }];
  const writeOffer = { ...offer, scope: 'code:write', worktrees };
  const submitWrite = (body: unknown = writeOffer, headers: Record<string, string> = proofs) =>
    request('POST', HOST_WRITE_CONTROL_PATH, desktopKey, body, headers);
  await empty(await submitWrite(), 404);
  process.env.LUCIDITY_HOST_WRITE_CONTROL = '1';
  await empty(await submitWrite(offer), 400);
  await empty(await request('POST', HOST_READ_CONTROL_PATH, desktopKey, writeOffer, proofs), 400);
  await empty(await submitWrite(writeOffer, {}), 403);
  await empty(await submitWrite(), 202);
  const granted = await request('GET', HOST_WRITE_CONTROL_PATH, hostKey);
  assert.equal(granted.status, 200);
  const write = HostWriteEvidenceSchema.parse(await granted.json());
  const [{ group }] = await db.select({ group: accountDevices.installationGroupId }).from(accountDevices)
    .where(eq(accountDevices.id, desktopRow));
  assert.deepEqual([write.scope, write.worktrees, write.controllerDeviceId], ['code:write', worktrees, group]);
  assert.equal((await read(hostKey)).id, id, 'a write offer leaves the read offer alone');

  // Main reaches only a computer that says it takes it. An older one would refuse the whole offer.
  const main = { ...writeOffer, checkouts: ['fixture/repo'] };
  await empty(await submitWrite({ ...writeOffer, worktrees: [] }), 400);
  await empty(await submitWrite(main), 503);
  await hello(daemon, { ...runtime, features: [SAME_HOST_MAIN_FEATURE] });
  await empty(await submitWrite(main), 202);
  const covering = HostWriteEvidenceSchema.parse(await (await request('GET', HOST_WRITE_CONTROL_PATH, hostKey)).json());
  assert.deepEqual([covering.worktrees, covering.checkouts], [worktrees, ['fixture/repo']]);
  await hello(daemon, runtime);
  await empty(await request('GET', HOST_WRITE_CONTROL_PATH, hostKey), 503);

  await hello(daemon, { ...runtime, appVersion: '1.2.2' });
  await empty(await poll(hostKey), 204);
  await t.test('a downgraded daemon cannot get a fresh offer using the prior compatibility verdict', async () => {
    await empty(await submit(), 403);
  });
  await hello(daemon, runtime);
  await empty(await poll(hostKey), 204);
  await empty(await submit(), 202);
  assert.notEqual((await read(hostKey)).id, id);

  await publish(supervisor, runtime.protocol, '1.2.4');
  await t.test('a supervisor-only version change clears a pending offer and blocks new offers', async () => {
    await empty(await poll(hostKey), 204);
    await empty(await submit(), 403);
  });
  await publish(supervisor, runtime.protocol);
  await empty(await poll(hostKey), 204);
  await empty(await submit(), 202);
  assert.equal((await read(hostKey)).version, version);

  await publish(supervisor, runtime.protocol + 1);
  await empty(await submit(), 403);
  await empty(await poll(hostKey), 204);
  await publish(supervisor, runtime.protocol);
  await empty(await submit(), 202);

  const replacementKey = 'luc_pc_' + 'f'.repeat(48);
  const replacedAt = await pair(replacementKey, pairedAt);
  assert.notEqual(replacedAt, pairedAt);
  assert.equal((await poll(hostKey)).status, 401);
  const replacement = await connectHost(replacementKey);
  await publish(replacement.supervisor, runtime.protocol);
  await empty(await poll(replacementKey), 204);
  await empty(await submit(), 202);
  const updated = await read(replacementKey);
  assert.equal(updated.pairedAt, replacedAt);
  assert.equal(updated.host, hash(replacementKey));

  const lan = PAIRED_LAN_ENROLLMENT_PATH;
  const lanOffer = { computerId, release, publicKey: 'dGVzdA==', read: { settings: true } };
  await empty(await request('POST', lan, desktopKey, lanOffer, proofs), 404);
  const lanFlag = process.env.LUCIDITY_PAIRED_LAN_ENROLLMENT;
  process.env.LUCIDITY_PAIRED_LAN_ENROLLMENT = '1';
  t.after(() => {
    if (lanFlag === undefined) delete process.env.LUCIDITY_PAIRED_LAN_ENROLLMENT;
    else process.env.LUCIDITY_PAIRED_LAN_ENROLLMENT = lanFlag;
  });
  const hostHeaders = { [DEVICE_INSTALLATION_PROOF_HEADER]: hostProof };
  await empty(await request('POST', lan, desktopKey, lanOffer), 403);
  await empty(await request('POST', lan, ALICE.key, lanOffer, proofs), 403);
  await empty(await request('GET', lan + '/host', replacementKey, undefined, proofs), 403);
  const selected = await request('GET', lan + '/host', replacementKey, undefined, hostHeaders);
  assert.equal(selected.status, 200);
  const hostBinding = await selected.json() as { generation: string };
  await publish(replacement.supervisor, runtime.protocol, '1.2.4');
  await empty(await request('POST', lan, desktopKey, lanOffer, proofs), 409);
  await publish(replacement.supervisor, runtime.protocol);
  const start = await request('POST', lan, desktopKey, lanOffer, proofs);
  assert.equal(start.status, 201);
  const challenge = LanChallenge.parse(await start.json());
  assert.equal(challenge.pair.deviceRecord, desktopRow);
  assert.equal(challenge.pair.generation, hostBinding.generation);
  const lanProof = { signature: 'dGVzdA==' };
  await empty(await request('PUT', lan + '/requests/' + challenge.id + '/proof', desktopKey, lanProof, proofs), 204);
  const pending = await request('GET', lan + '/pending', replacementKey, undefined, hostHeaders);
  assert.equal(pending.status, 200);
  assert.deepEqual(await pending.json(), { ...challenge, ...lanProof });

  assert.equal((await request('DELETE', '/api/devices/' + desktopRow, accessKey)).status, 204);
  const self = await request('POST', lan + '/self', desktopKey, challenge.pair, proofs);
  assert.equal(self.status, 401);
  assert.deepEqual(await self.json(), { code: 'PAIRED_LAN_REVOKED', deviceRecord: desktopRow, generation: hostBinding.generation });
  const wrongProof = await request('POST', lan + '/self', desktopKey, challenge.pair, hostHeaders);
  assert.equal(wrongProof.status, 401);
  assert.equal((await wrongProof.json() as { code: string }).code, 'DEVICE_REVOKED');
  const status = await request('POST', lan + '/status', replacementKey, [challenge.pair], hostHeaders);
  assert.deepEqual(await status.json(), { revoked: [{ deviceRecord: desktopRow, generation: hostBinding.generation }] });
  await empty(await request('GET', lan + '/pending', replacementKey, undefined, hostHeaders), 204);
  assert.equal((await submit()).status, 401);
  await empty(await poll(replacementKey), 204);
});
