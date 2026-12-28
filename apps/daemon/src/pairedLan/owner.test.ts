import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign, X509Certificate } from 'node:crypto';
import { mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { request as https } from 'node:https';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { COMPUTER_INSTALLATION_PROOF_FILE } from '@lucidity/shared/device-proof-file';
import { lanProofMessage, type LanChallenge, type LanEnrollment } from '@lucidity/shared/paired-lan-enrollment';
import type { LanService } from './discovery.js';
import { lanInterfaceAddress, startPairedLanOwner } from './owner.js';

const skip = process.platform !== 'darwin' && 'macOS protected path checks required';
const apiKey = 'luc_pc_' + 'a'.repeat(64), installationProof = 'b'.repeat(64), apiUrl = 'https://api.lucidity.build';
const installed = { apiKey, apiUrl, computerId: 'computer', version: '1.0.0', protocol: 1, installationProof };
const peer = { accountId: 'account', deviceId: 'phone', computerId: 'computer', protocol: 1 };
const deviceRecord = randomUUID();

async function host(t: TestContext) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'lan-owner-'));
  const save = (key = apiKey) => writeFile(join(root, 'config.json'), JSON.stringify({ apiUrl, apiKey: key }), { mode: 0o600 });
  await save();
  await writeFile(join(root, 'computer-id'), 'computer', { mode: 0o600 });
  await writeFile(join(root, COMPUTER_INSTALLATION_PROOF_FILE), installationProof, { mode: 0o600 });
  const state = { generation: 'a'.repeat(64), paired: true, unavailable: 0, offline: false, revoked: false,
    address: '127.0.0.1' as string | undefined, pending: undefined as unknown, result: undefined as LanEnrollment | undefined,
    published: [] as LanService[], live: 0, errors: [] as unknown[] };
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    if (state.offline) throw Error('offline');
    if (state.unavailable) return new Response(null, { status: state.unavailable });
    const path = new URL(input).pathname;
    if (path.endsWith('/host')) return state.paired
      ? Response.json({ accountId: 'account', computerId: 'computer', generation: state.generation })
      : new Response(null, { status: 403 });
    if (path.endsWith('/status')) return Response.json({ revoked: state.revoked
      ? [{ deviceRecord, generation: state.generation }] : [] });
    if (path.endsWith('/pending')) {
      const body = state.pending; state.pending = undefined;
      return body ? Response.json(body) : new Response(null, { status: 204 });
    }
    if (path.endsWith('/result')) state.result = JSON.parse(String(init!.body));
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const controller = new AbortController();
  const start = async () => {
    const owner = await startPairedLanOwner({ enabled: true, root, installed, signal: controller.signal, fetch: fetcher,
      address: () => state.address, allowInPlace: () => false, onError: error => { state.errors.push(error); },
      sources: { config: () => { throw Error('unused'); }, history: async () => { throw Error('unused'); } },
      publish: service => { state.published.push(service); state.live++; return { close() { state.live--; } }; } });
    assert.ok(owner);
    t.after(() => owner.close());
    return owner;
  };
  t.after(async () => { controller.abort(); await rm(root, { recursive: true, force: true }); });
  const service = () => state.published.at(-1)!;
  return { root, state, save, start, controller, service };
}

const listening = (port: number) => new Promise<boolean>(resolve => {
  const socket = connect({ host: '127.0.0.1', port }, () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});
async function until(condition: () => boolean | Promise<boolean>) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await condition()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail('condition not reached');
}

test('nothing is created or listens with the switch off or without a managed install', { skip }, async t => {
  const { root, controller } = await host(t);
  const base = { root, signal: controller.signal, allowInPlace: () => false, onError: assert.fail,
    sources: { config: () => assert.fail(), history: async () => assert.fail() } };
  const before = await readdir(root);
  assert.equal(await startPairedLanOwner({ ...base, enabled: false, installed }), undefined);
  assert.equal(await startPairedLanOwner({ ...base, enabled: true }), undefined);
  assert.deepEqual(await readdir(root), before);
});

test('listens only after readiness, keeps listening offline, rebinds and survives restart', { skip }, async t => {
  const { state, start, service } = await host(t);
  const owner = await start();
  await owner.refresh();
  assert.equal(state.published.length, 0);
  owner.setRelayAvailable(true);
  await owner.refresh();
  assert.ok(await listening(service().port));
  state.offline = true;
  owner.setRelayAvailable(false);
  await owner.refresh();
  assert.equal(state.live, 1);
  assert.equal(state.published.length, 1);
  state.address = undefined;
  await owner.refresh();
  assert.equal(state.live, 0);
  assert.equal(await listening(service().port), false);
  state.address = '127.0.0.1';
  await owner.refresh();
  assert.equal(state.live, 1);
  await owner.close();
  assert.equal(state.live, 0);
  state.offline = false;
  const again = await start();
  again.setRelayAvailable(true);
  await again.refresh();
  assert.equal(service().serviceName, state.published[0]!.serviceName);
  assert.equal(service().port, state.published[0]!.port);
  assert.deepEqual(state.errors, []);
});

test('a server failure keeps the confirmed pairing', { skip }, async t => {
  const { state, start } = await host(t);
  const owner = await start();
  owner.setRelayAvailable(true);
  await owner.refresh();
  for (const status of [500, 502, 503, 429]) {
    state.unavailable = status;
    await owner.refresh();
    assert.equal(state.live, 1, String(status));
  }
  assert.deepEqual(state.errors, []);
});

test('withdraws on refusal, revoked pairing, new pairing, sign-out and shutdown', { skip }, async t => {
  const { state, start, service, save, controller } = await host(t);
  const owner = await start();
  const up = async () => { owner.setRelayAvailable(true); await owner.refresh(); assert.equal(state.live, 1); };
  await up();
  const first = service();
  owner.relayDenied();
  await owner.refresh();
  assert.equal(state.live, 0);
  assert.equal(await listening(first.port), false);
  await up();
  state.paired = false;
  await owner.refresh();
  assert.equal(state.live, 0);
  state.paired = true;
  state.generation = 'c'.repeat(64);
  await up();
  assert.notEqual(service().serviceName, first.serviceName);
  await save('luc_pc_' + 'd'.repeat(64));
  await until(() => state.live === 0);
  await save();
  await up();
  controller.abort();
  await until(() => state.live === 0);
  assert.deepEqual(state.errors, []);
});

test('serves the enrolled device, refuses another and drops a revoked one', { skip }, async t => {
  const { state, start, service } = await host(t);
  const owner = await start();
  owner.setRelayAvailable(true);
  await owner.refresh();
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const now = Date.now();
  const challenge: LanChallenge = { id: randomUUID(), issuedAt: now, deadline: now + 90_000,
    pair: { peer, deviceRecord, generation: state.generation, clientRelease: 'c', daemonRelease: '1.0.0' },
    offer: { computerId: 'computer', release: 'c', read: { settings: true },
      publicKey: key.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') } };
  state.pending = { ...challenge,
    signature: sign('sha256', Buffer.from(lanProofMessage(challenge)), key.privateKey).toString('base64') };
  // The enrollment service polls on its own timer; a restart of the session asks immediately.
  owner.relayDenied();
  owner.setRelayAvailable(true);
  await owner.refresh();
  await until(() => !!state.result);
  const enrollment = state.result!;
  const pem = (der: string) => new X509Certificate(Buffer.from(der, 'base64')).toString();
  const probe = (cert: string, privateKey: string) => new Promise<number>(resolve => {
    const body = JSON.stringify({ kind: 'paired-lan-probe', scope: peer });
    const call = https({ host: '127.0.0.1', port: service().port, servername: service().hostname, method: 'POST',
      path: '/v1/paired-reads', ca: pem(enrollment.anchor), cert, key: privateKey, agent: false,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
    response => { response.resume(); resolve(response.statusCode!); });
    call.on('error', () => resolve(0));
    call.end(body);
  });
  const own = () => probe(pem(enrollment.client), key.privateKey.export({ format: 'pem', type: 'pkcs8' }) as string);
  assert.equal(await own(), 200);
  const stranger = await host(t);
  const { openLanIdentity, lanIdentityBinding } = await import('./identity.js');
  const foreign = await openLanIdentity(stranger.root, lanIdentityBinding(['foreign']));
  assert.notEqual(await probe(foreign.tls.cert, foreign.tls.key), 200);
  // A restarted listener still honors the saved lease, so the next refusal is the revocation.
  owner.relayDenied();
  owner.setRelayAvailable(true);
  await owner.refresh();
  assert.equal(await own(), 200);
  state.revoked = true;
  owner.relayDenied();
  owner.setRelayAvailable(true);
  await owner.refresh();
  await until(async () => await listening(service().port) && await own() !== 200);
});

/** Enrolls one device whose request the control plane stamped `aheadMs` ahead of this Mac's clock. */
async function enrollWithMacBehind(t: TestContext, aheadMs: number) {
  const { state, start, service } = await host(t);
  const owner = await start();
  owner.setRelayAvailable(true);
  await owner.refresh();
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const issuedAt = Date.now() + aheadMs;
  const challenge: LanChallenge = { id: randomUUID(), issuedAt, deadline: issuedAt + 90_000,
    pair: { peer, deviceRecord, generation: state.generation, clientRelease: 'c', daemonRelease: '1.0.0' },
    offer: { computerId: 'computer', release: 'c', read: { settings: true },
      publicKey: key.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') } };
  state.pending = { ...challenge,
    signature: sign('sha256', Buffer.from(lanProofMessage(challenge)), key.privateKey).toString('base64') };
  owner.relayDenied();
  owner.setRelayAvailable(true);
  await owner.refresh();
  return { state, service, key };
}

test('serves a device enrolled while this Mac clock is slightly behind', { skip }, async t => {
  const { state, service, key } = await enrollWithMacBehind(t, 5_000);
  await until(() => !!state.result);
  const enrollment = state.result!;
  const pem = (der: string) => new X509Certificate(Buffer.from(der, 'base64')).toString();
  const body = JSON.stringify({ kind: 'paired-lan-probe', scope: peer });
  const status = await new Promise<number>(resolve => {
    const call = https({ host: '127.0.0.1', port: service().port, servername: service().hostname, method: 'POST',
      path: '/v1/paired-reads', ca: pem(enrollment.anchor), cert: pem(enrollment.client),
      key: key.privateKey.export({ format: 'pem', type: 'pkcs8' }) as string, agent: false,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
    response => { response.resume(); resolve(response.statusCode!); });
    call.on('error', () => resolve(0));
    call.end(body);
  });
  assert.equal(status, 200);
});

test('refuses a request stamped further ahead than the clock tolerance', { skip }, async t => {
  const { state } = await enrollWithMacBehind(t, 10 * 60_000);
  assert.equal(state.result, undefined);
});

test('binds only wired or Wi-Fi private addresses', () => {
  const entry = (address: string, internal = false) => ({ address, internal, family: 'IPv4' }) as never;
  assert.equal(lanInterfaceAddress({ lo0: [entry('127.0.0.1', true)], utun3: [entry('10.0.0.2')],
    en1: [entry('192.168.1.9')], en0: [entry('8.8.8.8')], bridge100: [entry('192.168.64.1')] }), '192.168.1.9');
  assert.equal(lanInterfaceAddress({ en0: [entry('169.254.2.2')], awdl0: [entry('10.1.1.1')] }), undefined);
});
