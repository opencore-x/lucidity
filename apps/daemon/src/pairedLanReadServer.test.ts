import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import test from 'node:test';
import type { DaemonConfigView } from '@lucidity/shared';
import { CodeReadRoutes, type CodeReadRequest } from '@lucidity/shared';
import { nodePairedLanReadClient } from '@lucidity/shared/paired-lan-node';
import { pairedLanTestCertificates } from './pairedLanReadTestCertificates.js';
import { startPairedLanReads, type VerifiedPairedLanGrant } from './pairedLanReadLifecycle.js';
import { createPairedLanReadServer } from './pairedLanReadServer.js';
import { ScopedComputerReads, type OfflineReadSession } from './scopedReads.js';
import { PAIRED_LAN_LEASE_MS } from '@lucidity/shared/paired-lan-enrollment';

const hostname = 'fixture.local';
const scope = { repoId: 'fixture/main', revision: '1' };
const id = '01900000-0000-7000-8000-000000000099';
const configRequest = { id, kind: 'getConfig' } as const;
const historyRequest = { id, kind: 'workspaces', command: { action: 'history', checkout: true, ...scope } } as const;
const peer = { accountId: 'fixture-account', deviceId: 'fixture-client', computerId: 'fixture-host', protocol: 1 };
const settings = {
  apiKey: 'synthetic-secret', oauthToken: 'synthetic-token', apiUrl: 'https://fixture.invalid',
  machineName: 'Fixture', briefingTime: '08:00', chatModel: 'sonnet', chatEffort: 'medium',
  codeModel: 'sonnet', codeEffort: 'medium', delivery: 'stdout', vaultPath: '', shellCwd: '', reflect: false,
  chatPort: 0, weeklyReview: false, weeklyReviewDay: 0, weeklyReviewTime: '18:00', repos: [], repoRoots: [], allowInPlace: true,
  timezone: null, notesPath: null, workspaceRoot: null, hasOauthToken: true,
  agentMode: 'off', capabilities: { tasks: false, memory: false, connected: false },
} satisfies DaemonConfigView & { apiKey: string; oauthToken: string };

test('mutually authenticated loopback reads and final denial behavior', async t => {
  const certs = pairedLanTestCertificates(t, hostname);
  let now = Date.now();
  const lease: OfflineReadSession['lease'] = {
    ...peer, id: 'fixture-lease', issuedAt: now, expiresAt: now + PAIRED_LAN_LEASE_MS, settings: true, history: scope,
  };
  let enrolled = true;
  let configReads = 0;
  let historyReads = 0;
  let held: { entered(): void; release: Promise<void> } | undefined;
  let currentRevision = scope.revision;
  const reads = new ScopedComputerReads({
    authority: () => peer, now: () => now,
    config: () => { configReads++; return settings; },
    async history(target) {
      assert.deepEqual(target, scope);
      historyReads++;
      held?.entered();
      await held?.release;
      return { workers: [], checkout: { ...target, revision: currentRevision, conversationId: 'fixture-history' } };
    },
  });
  async function serve(identity: typeof certs.server) {
    const server = createPairedLanReadServer({
      ...identity, clientCa: certs.ca, reads, now: () => now,
      session: fingerprint => enrolled && fingerprint === certs.client.fingerprint
        ? { peer, lease, compatible: true } : undefined,
    });
    server.listen(0, '127.0.0.1');
    t.after(() => new Promise<void>((resolve, reject) => {
      server.close(error => { if (error) reject(error); else resolve(); });
      server.closeAllConnections();
    }));
    await once(server, 'listening');
    return { server, port: (server.address() as AddressInfo).port };
  }
  const { server, port } = await serve(certs.server);
  const { port: wrongPort } = await serve(certs.wrongServer);
  let addresses = ['127.0.0.1'];
  const resolved: string[] = [];
  const enrollment = { hostname, port, serverCa: certs.ca, serverFingerprint256: certs.server.fingerprint,
    clientCert: certs.client.cert, clientKey: certs.client.key };
  const resolveLocal = async (name: string) => { resolved.push(name); return addresses; };
  const client = nodePairedLanReadClient(enrollment, resolveLocal);
  const { signal } = new AbortController();
  const routes = new CodeReadRoutes(() => now);
  routes.bind(peer);
  const probe = () => routes.probe('lan', scope => client.probe(scope, signal));
  let relayCalls = 0;
  let relayAvailable = false;
  const relay = { pair: () => relayAvailable ? peer : undefined, read: async (request: CodeReadRequest) => {
    relayCalls++;
    assert.equal(request.kind, 'getConfig');
    return { state: 'ready' as const, value: { kind: 'config' as const, requestId: request.id, config: settings } };
  } };
  async function read(request: CodeReadRequest) {
    const result = await routes.read(request, relay, signal);
    assert.equal(result.state, 'ready');
    return result.value;
  }

  await t.test('paired identity survives address refresh and returns scoped history and redacted Settings', async () => {
    const expected = { kind: 'workspaces', requestId: id,
      snapshot: { workers: [], checkout: { ...scope, conversationId: 'fixture-history' } } };
    addresses = ['127.0.0.2', '127.0.0.1'];
    const verifying = performance.now();
    assert.equal((await probe()).state, 'ready');
    assert.equal(historyReads + configReads, 0, 'proving the lease must not read private data');
    t.diagnostic(`Cold supervisor verification with a stale address first: ${(performance.now() - verifying).toFixed(2)} ms`);
    const cold = performance.now();
    assert.deepEqual(await read(historyRequest), expected);
    t.diagnostic(`First supervised history read with a stale address first: ${(performance.now() - cold).toFixed(2)} ms`);
    addresses = ['127.0.0.1'];
    const config = await read(configRequest);
    assert.equal(config.kind, 'config');
    assert.equal(JSON.stringify(config).includes('synthetic-secret'), false);
    assert.equal(JSON.stringify(config).includes('synthetic-token'), false);
    const currentAddress: number[] = [];
    const staleFirst: number[] = [];
    for (let i = 0; i < 20; i++) {
      addresses = i % 2 ? ['127.0.0.2', '127.0.0.1'] : ['127.0.0.1'];
      const started = performance.now();
      const history = await read(historyRequest);
      (i % 2 ? staleFirst : currentAddress).push(performance.now() - started);
      assert.deepEqual(history, expected);
    }
    assert.deepEqual(resolved, Array(23).fill(hostname));
    assert.equal(relayCalls, 0);
    for (const [label, samples] of [['current address', currentAddress], ['stale address first', staleFirst]] as const) {
      samples.sort((a, b) => a - b);
      t.diagnostic(`10 loopback reads, ${label}: p50 ${samples[4]!.toFixed(2)} ms, p95 ${samples[9]!.toFixed(2)} ms`);
    }
    addresses = ['127.0.0.1'];
  });

  await t.test('isolated network permits relay fallback, certificate and authorization denials are final', async () => {
    addresses = ['127.0.0.2', '127.0.0.3', '127.0.0.4', '127.0.0.5'];
    const unreachable = performance.now();
    relayAvailable = true;
    assert.equal((await read(configRequest)).kind, 'config');
    t.diagnostic(`Four unreachable loopback addresses: ${(performance.now() - unreachable).toFixed(2)} ms`);
    addresses = [];
    relayAvailable = false;
    assert.deepEqual(await routes.read(configRequest, relay), { state: 'unavailable' });
    relayAvailable = true;
    assert.equal((await read(configRequest)).kind, 'config');
    addresses = ['127.0.0.1'];
    assert.equal((await read(configRequest)).kind, 'config', 'rediscovery reuses the existing lease');
    const deny = async (overrides: Partial<typeof enrollment>, scope = peer) => {
      const candidate = nodePairedLanReadClient({ ...enrollment, ...overrides }, resolveLocal);
      const attempted = new CodeReadRoutes(() => now);
      attempted.bind(scope);
      assert.equal((await attempted.probe('lan', expected => candidate.probe(expected, signal))).state, 'denied');
      assert.equal((await attempted.read(configRequest, relay)).state, 'denied');
    };
    await deny({ port: wrongPort });
    await deny({ hostname: 'different.local' });
    await deny({}, { ...peer, protocol: peer.protocol + 1 });
    for (const unknown of [certs.unknownClient, certs.untrustedClient]) {
      await deny({ clientCert: unknown.cert, clientKey: unknown.key });
    }
    assert.equal(configReads, 2);
    assert.equal((await routes.read({ ...historyRequest, command: { ...historyRequest.command, revision: 'wrong' } }, relay)).state, 'denied');
    assert.equal((await routes.read({ id, kind: 'setConfig' } as unknown as CodeReadRequest, relay)).state, 'denied');
    const previous = lease.id;
    lease.id = 'replacement-grant';
    assert.equal((await routes.read(historyRequest, relay)).state, 'denied');
    lease.id = previous;
    server.setSecureContext({ ...certs.wrongServer, ca: certs.ca, minVersion: 'TLSv1.3' });
    try {
      assert.equal((await routes.read(historyRequest, relay)).state, 'denied');
    } finally {
      server.setSecureContext({ ...certs.server, ca: certs.ca, minVersion: 'TLSv1.3' });
    }
    now = lease.expiresAt;
    assert.equal((await routes.read(historyRequest, relay)).state, 'denied');
    const expired = new CodeReadRoutes(() => now);
    expired.bind(peer);
    assert.equal((await expired.probe('lan', scope => client.probe(scope, signal))).state, 'denied');
    assert.equal((await expired.read(historyRequest, relay)).state, 'denied');
    assert.equal(historyReads, 21);
    assert.equal(relayCalls, 2);
    now = lease.issuedAt;
  });

  await t.test('a connected peer that stalls TLS stays final and releases its socket on timeout or abort', async test => {
    const sockets = new Set<Socket>();
    const stalled = createServer(socket => {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.once('close', () => sockets.delete(socket));
      socket.resume();
    });
    stalled.listen(0, '127.0.0.1');
    test.after(() => new Promise<void>(resolve => {
      for (const socket of sockets) socket.destroy();
      stalled.close(() => resolve());
    }));
    await once(stalled, 'listening');
    const route = nodePairedLanReadClient({ ...enrollment, port: (stalled.address() as AddressInfo).port },
      async () => ['127.0.0.1', '127.0.0.2']);
    for (const abortRead of [false, true]) {
      const accepted = once(stalled, 'connection');
      const controller = new AbortController();
      const cancelled = new Error('Changed workspace');
      const read = route.read(historyRequest, controller.signal);
      const [socket] = await Promise.race([accepted, read.then(() => assert.fail('Unexpected fixture reply'))]);
      const closed = new Promise<void>(resolve => socket.once('close', resolve));
      if (abortRead) controller.abort(cancelled);
      await assert.rejects(read, abortRead ? error => error === cancelled : { code: 'failed' });
      await closed;
      assert.equal(sockets.size, 0);
    }
    assert.equal(historyReads, 21);
  });

  await t.test('revocation during a read and cancellation reject delayed results', async () => {
    for (const outcome of ['revocation', 'abort']) {
      let release!: () => void;
      let entered!: () => void;
      const readStarted = new Promise<void>(resolve => { entered = resolve; });
      held = { entered, release: new Promise(resolve => { release = resolve; }) };
      const controller = new AbortController();
      const abort = new Error('Fixture scope changed');
      const pending = routes.read(historyRequest, relay, controller.signal);
      await Promise.race([readStarted, pending.then(() => assert.fail('Read completed before the fixture released it'))]);
      if (outcome === 'revocation') enrolled = false;
      else controller.abort(abort);
      release();
      if (outcome === 'revocation') assert.equal((await pending).state, 'denied');
      else await assert.rejects(pending, error => error === abort);
      held = undefined;
      enrolled = true;
    }
    assert.equal(relayCalls, 2);
  });

  await t.test('a cold reader discovers the granted conversation, then reads its revisioned history', async () => {
    // A new supervisor with no saved repository, Worker or revision.
    const cold = new CodeReadRoutes(() => now);
    cold.bind(peer);
    assert.equal((await cold.probe('lan', expected => client.probe(expected, signal))).state, 'ready');
    const before = historyReads;
    const discovered = await cold.discover(id, { limit: 1 }, signal);
    assert.deepEqual(discovered, { state: 'ready', value: { kind: 'workspaceDiscovery', requestId: id,
      workspaces: [{ repoId: scope.repoId, label: 'Main', revision: scope.revision }] } });
    assert.ok(discovered.state === 'ready');
    const [selected] = discovered.value.workspaces;
    const history = await cold.read({ id, kind: 'workspaces', command: { action: 'history', checkout: true,
      repoId: selected!.repoId, revision: selected!.revision } }, relay, signal);
    assert.equal(history.state, 'ready');
    assert.equal(historyReads, before + 2);
    // Paging past the only entry lists nothing, and an invalid cursor is refused by the host.
    assert.deepEqual(await cold.discover(id, { after: JSON.stringify([scope.repoId, '']) }, signal),
      { state: 'ready', value: { kind: 'workspaceDiscovery', requestId: id, workspaces: [] } });
    assert.equal((await cold.discover(id, { after: 'not a cursor' }, signal)).state, 'denied');
    // Revocation and a wrong peer are final. Discovery never asks the relay.
    relayAvailable = true;
    enrolled = false;
    assert.equal((await cold.discover(id, undefined, signal)).state, 'denied');
    enrolled = true;
    const wrongPeer = new CodeReadRoutes(() => now);
    wrongPeer.bind({ ...peer, deviceId: 'another-client' });
    assert.equal((await wrongPeer.probe('lan', expected => client.probe(expected, signal))).state, 'denied');
    assert.equal((await wrongPeer.discover(id, undefined, signal)).state, 'denied');
    relayAvailable = false;
    assert.equal(relayCalls, 2);
  });

  await t.test('a cleared Main is answered as moved, so an open relay may serve it', async () => {
    const moved = new CodeReadRoutes(() => now);
    moved.bind(peer);
    assert.equal((await moved.probe('lan', expected => client.probe(expected, signal))).state, 'ready');
    currentRevision = '2';
    const unnamed = { id, kind: 'workspaces', command: { action: 'history', checkout: true, repoId: scope.repoId } } as const;
    for (const request of [unnamed, historyRequest])
      assert.deepEqual(await moved.read(request, relay, signal), { state: 'unavailable' });
    // Naming a revision the lease never covered is still a plain denial.
    assert.equal((await moved.read({ ...unnamed, command: { ...unnamed.command, revision: '2' } }, relay, signal)).state, 'denied');
    currentRevision = scope.revision;
  });
});

test('daemon lifecycle requires verified grants for each device and stops serving on authority change', async t => {
  const certs = pairedLanTestCertificates(t, hostname);
  const controller = new AbortController();
  let release = 'fixture-release';
  let configReads = 0;
  const grants = new Map<string, VerifiedPairedLanGrant>();
  const options = {
    address: '127.0.0.1', port: 0, identity: { ...certs.server, clientCa: certs.ca }, signal: controller.signal,
    authority: { runtime: () => ({ ...peer, release }), grant: (fingerprint: string) => grants.get(fingerprint) },
    sources: {
      config: () => { configReads++; return settings; },
      history: () => ({ workers: [], checkout: { ...scope, conversationId: 'fixture-history' } }),
    },
  };
  assert.equal(await startPairedLanReads(options), undefined);
  assert.equal(await startPairedLanReads({ ...options, enabled: true, authority: undefined }), undefined);
  await assert.rejects(startPairedLanReads({ ...options, enabled: true, address: '0.0.0.0' }), /explicit private/);
  const service = await startPairedLanReads({ ...options, enabled: true });
  assert.ok(service);
  t.after(service.close);
  const connect = (identity: typeof certs.client) => nodePairedLanReadClient({
    hostname, port: service.port, serverCa: certs.ca, serverFingerprint256: certs.server.fingerprint,
    clientCert: identity.cert, clientKey: identity.key,
  }, async () => [service.address]);
  const client = connect(certs.client);
  const other = connect(certs.unknownClient);
  const now = Date.now();
  const grant = (fingerprint256: string, who: typeof peer, id: string): VerifiedPairedLanGrant => ({
    fingerprint256, peer: who, daemonRelease: release,
    lease: { ...who, id, issuedAt: now, expiresAt: now + 60_000, settings: true },
  });
  grants.set(certs.client.fingerprint, grant(certs.client.fingerprint, peer, 'first'));
  assert.equal((await other.probe(peer)).state, 'denied', 'a second certificate from the same CA needs independent authorization');
  const otherPeer = { ...peer, deviceId: 'fixture-other' };
  grants.set(certs.unknownClient.fingerprint, grant(certs.unknownClient.fingerprint, otherPeer, 'second'));
  assert.equal((await other.probe(peer)).state, 'denied');
  assert.equal((await other.probe(otherPeer)).state, 'ready');
  await assert.rejects(client.read(configRequest, new AbortController().signal), { code: 'denied' });
  const access = await client.probe(peer);
  assert.equal(access.state, 'ready');
  assert.equal((await access.value.read(configRequest)).state, 'ready');
  assert.equal(configReads, 1);
  grants.delete(certs.client.fingerprint);
  assert.equal((await access.value.read(configRequest)).state, 'denied');
  release = 'different-release';
  assert.equal((await other.probe(otherPeer)).state, 'denied');
  release = 'fixture-release';
  assert.equal((await other.probe(otherPeer)).state, 'denied', 'observing a changed runtime retires this listener');
  controller.abort();
  await service.close();
  assert.equal((await other.probe(otherPeer)).state, 'unavailable');
});
