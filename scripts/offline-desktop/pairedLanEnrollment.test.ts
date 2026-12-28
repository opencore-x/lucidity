import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign, X509Certificate, type KeyObject } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createPairedLanEnrollmentControl } from '../../apps/api/src/routes/pairedLanEnrollmentControl.js';
import { type LanEnrollment, PAIRED_LAN_LEASE_MS, PAIRED_LAN_RENEW_AFTER_MS } from '../../packages/shared/dist/pairedLanEnrollment.js';
import { pairedLanClientEnrollment, type InstalledLanEnrollment, type LanClientSelection } from '../../packages/shared/dist/pairedLanClientEnrollment.js';
import { pairedLanClientStore } from '../../packages/shared/dist/pairedLanClientStore.js';
import { nodePairedLanReadClient } from '../../packages/shared/dist/pairedLanNode.js';
import { CodeReadRoutes } from '../../packages/shared/src/codeReadRoutes.js';
import { startDesktopPairedLanReads } from '../../apps/desktop/src/pairedLanReadRoute.js';
import { pairedLanIssuer } from '../../apps/daemon/src/pairedLan/certificates.js';
import { pairedLanEnrollment } from '../../apps/daemon/src/pairedLan/enrollment.js';
import { PairedLanLeaseStore } from '../../apps/daemon/src/pairedLan/leaseStore.js';

const hostname = 'fixture.local';
const apiUrl = 'https://api.lucidity.build';
const port = 43210;
const peer = { accountId: 'fixture-account', deviceId: 'phone', computerId: 'fixture-computer', protocol: 1 };
const hostCredential = { credential: 'synthetic-host', installationProof: 'a'.repeat(64) };
const clientCredential = { credential: 'synthetic-client', installationProof: 'b'.repeat(64) };

async function certificates(t: TestContext) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'luci-lan-enroll-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const openssl = execFileSync('/bin/sh', ['-c', 'command -v openssl'], { encoding: 'utf8' }).trim();
  const run = (...args: string[]) => execFileSync(openssl, args, { cwd: directory, stdio: 'pipe' });
  const newKey = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes'];
  await writeFile(join(directory, 'ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=ca\n[dn]\n' +
    '[ca]\nbasicConstraints=critical,CA:true\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n');
  run('req', '-x509', ...newKey, '-days', '2', '-subj', '/CN=fixture', '-config', 'ca.cnf',
    '-keyout', 'ca.key', '-out', 'ca.pem');
  run('req', '-new', ...newKey, '-subj', '/CN=' + hostname, '-keyout', 'host.key', '-out', 'host.csr');
  await writeFile(join(directory, 'server.cnf'),
    'basicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:' + hostname + '\n');
  run('x509', '-req', '-in', 'host.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-set_serial', '15',
    '-extfile', 'server.cnf', '-days', '2', '-out', 'host.pem');
  const caCertificate = join(directory, 'ca.pem'), serverCertificate = join(directory, 'host.pem');
  await Promise.all([caCertificate, serverCertificate, join(directory, 'ca.key')].map(path => chmod(path, 0o600)));
  const server = await readFile(serverCertificate);
  return { directory, ca: await readFile(caCertificate), server, serverKey: await readFile(join(directory, 'host.key')),
    issuer: pairedLanIssuer({ directory, caCertificate, caKey: join(directory, 'ca.key'), serverCertificate }) };
}

function certificate(encoded: string) { return new X509Certificate(Buffer.from(encoded, 'base64')); }

test('fresh verified pairing issues and rotates real TLS credentials with bounded offline reads and durable revocation', {
  // The production store verifies macOS ACLs or Windows owner restrictions.
  skip: process.platform !== 'darwin' && process.platform !== 'win32' && 'supported protected path checks required',
  timeout: 45_000,
}, async t => {
  const certs = await certificates(t);
  let now = Date.now(), available = true, registered = true, compatible = true;
  let generation = 'a'.repeat(64);
  let badProof = false, waits = 0;
  let reselect = false, rotateDuringIssuance = false;
  const deviceRecord = randomUUID(), hostRecord = randomUUID();
  const runtime = { ...peer, daemonRelease: 'daemon-release', generation, endpoint: { port, hostname },
    serverCertificate: new X509Certificate(certs.server).raw.toString('base64'), revision: 'initial' };
  const read = { history: { repoId: 'fixture', revision: '1' } };
  let client: LanClientSelection = { revision: 'client-1', generation, scope: { ...peer }, daemonRelease: runtime.daemonRelease,
    release: 'client-release', identity: clientCredential, read };
  const app = createPairedLanEnrollmentControl({
    enabled: () => true, now: () => now,
    async authenticate(c, role) {
      const auth = c.req.header('Authorization');
      if (role === 'client' && auth === 'Bearer ' + clientCredential.credential)
        return { accountId: peer.accountId, deviceRecord };
      if (role === 'host' && auth === 'Bearer ' + hostCredential.credential)
        return { accountId: peer.accountId, deviceRecord: hostRecord, generation, computerId: peer.computerId };
    },
    async pairing(accountId, device) {
      if (registered && accountId === peer.accountId && device === deviceRecord)
        return { generation, host: hostRecord, computerId: peer.computerId, deviceId: peer.deviceId, clientRelease: client.release };
    },
    compatibility: () => compatible ? { protocol: peer.protocol, daemonRelease: runtime.daemonRelease } : undefined,
  });
  const fetcher: typeof fetch = async (input, init) => {
    if (!available) throw Error('Fixture control outage');
    const url = new URL(String(input));
    assert.equal(url.origin, apiUrl);
    return app.request(url.pathname.replace('/api/paired-lan-enrollment', '') + url.search || '/', init);
  };
  const controller = new AbortController();
  const { signal } = controller;
  t.after(() => controller.abort());
  let store = await PairedLanLeaseStore.open(certs.directory);
  const host = () => pairedLanEnrollment({ enabled: true, current: () => runtime, identity: () => hostCredential,
    store, signal, apiUrl, fetch: fetcher, now: () => now,
    async issue(request, name, abort) {
      const result = await certs.issuer(request, name, abort);
      // OpenSSL uses the wall clock and the fixture advances its own clock.
      if (result) now = Math.max(now, result.validFrom);
      if (rotateDuringIssuance) runtime.revision = 'host-rotated-during-signing';
      return result;
    },
    authorize: (_pair, scope) => JSON.stringify(scope) === JSON.stringify(read) ? permissionUntil : undefined });
  let permissionUntil = now + 2 * PAIRED_LAN_LEASE_MS;
  let service = host();
  let storedClient: string | null = null;
  let installs = 0;
  const certsByHandle = new Map<string, string>();
  const keys = new Map<string, { publicKey: KeyObject; privateKey: KeyObject }>();
  const native = {
    async prepare() {
      const handle = randomUUID();
      const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      keys.set(handle, key);
      return { handle, publicKey: key.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
    },
    async sign(_revision: string, handle: string, message: string) {
      const key = keys.get(handle)!;
      return sign('sha256', Buffer.from(badProof ? message + ' altered' : message), key.privateKey).toString('base64');
    },
    async installIdentity(revision: string, handle: string, enrollment: LanEnrollment) {
      const key = keys.get(handle)!;
      const leaf = certificate(enrollment.client), anchor = certificate(enrollment.anchor), server = certificate(enrollment.server);
      assert.ok(leaf.verify(anchor.publicKey) && server.verify(anchor.publicKey));
      assert.ok(server.checkHost(hostname, { subject: 'never' }));
      assert.ok(leaf.publicKey.equals(key.publicKey));
      if (revision !== client.revision) return false;
      installs++;
      certsByHandle.set(handle, enrollment.client);
      return true;
    },
    async discard(_revision: string, handle: string) { keys.delete(handle); certsByHandle.delete(handle); },
    async matchesIdentity(handle: string, enrollment: LanEnrollment) {
      return !!keys.get(handle) && certsByHandle.get(handle) === enrollment.client;
    },
  };
  const clientStore = () => pairedLanClientStore({ current: () => client, now: () => now, native,
    storage: { read: async () => storedClient, write: async value => { storedClient = value; } } });
  const createClient = () => pairedLanClientEnrollment({
    enabled: true, apiUrl, signal, current: () => client, fetch: fetcher, now: () => now, protectedClient: clientStore(),
    async wait() {
      assert.ok(++waits <= 32, 'The fixture enrollment stopped progressing');
      await service.refresh();
      if (reselect) client.scope.deviceId = 'other';
      if (rotateDuringIssuance) now += 91_000;
    },
  });
  let enrollment = createClient();
  let historyGate: { entered(): void; pending: Promise<void> } | undefined;
  const listenerOptions = {
    enabled: true, address: '127.0.0.1', port: 0,
    identity: { cert: certs.server, key: certs.serverKey, clientCa: certs.ca },
    sources: {
      config: () => { throw Error('This was a history-only lease.'); },
      async history() {
        historyGate?.entered();
        await historyGate?.pending;
        return { workers: [], checkout: { repoId: 'fixture', revision: '1', conversationId: 'history' } };
      },
    },
  } satisfies Parameters<typeof service.startReads>[0];
  async function startServer(listenPort = 0) {
    const listener = await service.startReads({ ...listenerOptions, port: listenPort });
    assert.ok(listener);
    t.after(listener.close);
    runtime.endpoint.port = listener.port;
    return listener;
  }
  function credentials(record: InstalledLanEnrollment, key?: KeyObject, pin?: string) {
    const issued = record.enrollment;
    return { ...issued.endpoint, serverCa: certificate(issued.anchor).toString(),
      serverFingerprint256: pin ?? certificate(issued.server).fingerprint256, clientCert: certificate(issued.client).toString(),
      clientKey: (key ?? keys.get(record.handle)!.privateKey).export({ type: 'pkcs8', format: 'pem' }).toString() };
  }
  function transport(record: InstalledLanEnrollment, key?: KeyObject, pin?: string) {
    return nodePairedLanReadClient(credentials(record, key, pin), async () => ['127.0.0.1']);
  }
  function desktop(record: InstalledLanEnrollment, leaseId = record.enrollment.lease.id) {
    const routes = new CodeReadRoutes();
    routes.bind(peer);
    const route = startDesktopPairedLanReads({
      enabled: true, current: () => true, signal, routes,
      enrollment: { scope: peer, leaseId, expiresAt: record.enrollment.lease.expiresAt, transport: credentials(record) },
      resolveLocal: async name => { assert.equal(name, hostname); return ['127.0.0.1']; },
      route: (request, abort) => routes.read(request, {
        pair: () => peer,
        async read() { assert.fail('The LAN fixture must not use the relay.'); },
      }, abort),
    });
    assert.ok(route);
    t.after(route.close);
    return route;
  }

  assert.equal(await service.startReads({ ...listenerOptions, enabled: undefined }), undefined);
  assert.equal(await service.startReads({ ...listenerOptions, identity: { ...listenerOptions.identity, cert: certs.ca } }), undefined);
  let listener = await startServer();
  badProof = true;
  await enrollment.refresh();
  assert.equal(installs, 0);
  badProof = false;
  now++;
  await enrollment.refresh();
  const first = await enrollment.active();
  assert.ok(first);
  assert.equal(first.enrollment.lease.expiresAt, first.enrollment.lease.issuedAt + PAIRED_LAN_LEASE_MS);
  const issued = transport(first);
  const scoped = await issued.probe(peer, signal);
  assert.equal(scoped.state, 'ready');
  assert.equal(scoped.value.expiresAt, first.enrollment.lease.expiresAt);
  const history = { id: '01900000-0000-7000-8000-000000000099', kind: 'workspaces' as const,
    command: { action: 'history' as const, checkout: true as const, ...read.history } };
  const result = await scoped.value.read(history, signal);
  assert.equal(result.state, 'ready');
  assert.equal(result.value.kind, 'workspaces');
  assert.equal((await scoped.value.read({ kind: 'getConfig', id: history.id }, signal)).state, 'denied');
  assert.equal((await transport(first, undefined, '00:'.repeat(31) + '00').probe(peer, signal)).state, 'denied');
  const panel = desktop(first);
  assert.equal((await panel.read(history, signal)).state, 'ready');
  assert.equal((await desktop(first, randomUUID()).read(history, signal)).state, 'denied');
  for (const withdrawPermission of [false, true]) {
    let entered!: () => void, release!: () => void;
    const reading = new Promise<void>(resolve => { entered = resolve; });
    historyGate = { entered, pending: new Promise<void>(resolve => { release = resolve; }) };
    const cancellation = new AbortController();
    const pending = panel.read(history, cancellation.signal);
    const deadline = permissionUntil;
    try {
      await Promise.race([reading, pending.then(() => assert.fail('The held history read did not reach the daemon.'))]);
      if (withdrawPermission) {
        permissionUntil = now;
        release();
        assert.equal((await pending).state, 'denied');
      } else {
        cancellation.abort();
        await assert.rejects(pending, error => error === cancellation.signal.reason);
      }
    } finally { release(); historyGate = undefined; permissionUntil = deadline; }
  }

  await enrollment.refresh();
  assert.equal(installs, 1, 'a fresh lease is not replaced');
  available = false;
  now += PAIRED_LAN_RENEW_AFTER_MS;
  await assert.rejects(enrollment.refresh()!, /Fixture control outage/);
  const offline = await issued.probe(peer, signal);
  assert.equal(offline.state, 'ready');
  assert.equal(offline.value.expiresAt, first.enrollment.lease.expiresAt);
  await listener.close();
  store = await PairedLanLeaseStore.open(certs.directory);
  service = host();
  listener = await startServer(listener.port);
  assert.equal((await issued.probe(peer, signal)).state, 'ready');
  available = true;
  compatible = false;
  await enrollment.refresh();
  assert.equal(installs, 1);
  compatible = true;
  // A short permission, so the replacement can be seen to run out.
  permissionUntil = now + 12 * 60_000;
  await enrollment.refresh();
  const second = await enrollment.active();
  assert.ok(second && second.handle !== first.handle);
  assert.notEqual(second.enrollment.lease.id, first.enrollment.lease.id);
  assert.equal((await issued.probe(peer, signal)).state, 'denied');

  available = false;
  now = second.enrollment.lease.expiresAt + 1;
  assert.equal(await enrollment.active(), undefined);
  assert.equal((await transport(second).probe(peer, signal)).state, 'denied');
  available = true;
  permissionUntil = now + 12 * 60_000;
  await enrollment.refresh();
  const third = await enrollment.active();
  assert.ok(third);
  assert.equal(third.enrollment.lease.expiresAt, permissionUntil);
  const revoked = transport(third);
  assert.equal((await revoked.probe(peer, signal)).state, 'ready');
  const monotonic = performance.now.bind(performance);
  let passed = 0;
  t.mock.method(performance, 'now', () => monotonic() + passed);
  const wall = now;
  passed = 12 * 60_000;
  now = third.enrollment.lease.issuedAt;
  assert.equal(await enrollment.active(), undefined, 'setting the clock back does not extend the device lease');
  assert.equal((await revoked.probe(peer, signal)).state, 'denied', 'nor the Mac grant');
  passed = 0;
  now = wall;
  assert.equal((await revoked.probe(peer, signal)).state, 'ready');
  runtime.revision = 'runtime-replaced';
  assert.equal((await revoked.probe(peer, signal)).state, 'denied');
  await listener.close();
  listener = await startServer(listener.port);
  assert.equal((await revoked.probe(peer, signal)).state, 'ready');
  registered = false;
  await service.refresh();
  await enrollment.refresh();
  enrollment = createClient();
  assert.equal(await enrollment.active(), undefined);
  assert.ok(storedClient && JSON.stringify(storedClient).includes(third.enrollment.pair.deviceRecord));
  await listener.close();
  store = await PairedLanLeaseStore.open(certs.directory);
  service = host();
  await startServer(listener.port);
  registered = true;
  assert.equal(store.allowed(third.enrollment.pair), false);
  assert.equal((await revoked.probe(peer, signal)).state, 'denied');

  generation = 'b'.repeat(64);
  runtime.generation = generation;
  runtime.revision = 'replaced';
  client = { ...client, generation, revision: 'new-pair' };
  now += 91_000;
  permissionUntil = now + 5 * 60_000;
  rotateDuringIssuance = true;
  const before = installs;
  await enrollment.refresh();
  assert.equal(installs, before);
  assert.ok(store.records().every(entry => entry.enrollment.pair.generation !== generation));
  rotateDuringIssuance = false;
  reselect = true;
  await enrollment.refresh();
  assert.equal(installs, before);
  assert.equal(await enrollment.active(), undefined);
});

test('status checks cover all live grants within the UTF-8 body cap and persist revocations before later batches', {
  skip: process.platform !== 'darwin' && process.platform !== 'win32' && 'supported protected path checks required',
}, async t => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'luci-lan-status-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'paired-lan-grants.json');
  let now = Date.now();
  const generation = 'a'.repeat(64);
  const runtime = { accountId: randomUUID(), computerId: randomUUID(), protocol: 1, generation,
    daemonRelease: '界'.repeat(120), endpoint: { hostname, port }, serverCertificate: 'Y2VydA==', revision: 'live' };
  const active = Array.from({ length: 100 }, (_, index) => ({
    fingerprint256: index.toString(16).padStart(2, '0').toUpperCase() + ':00'.repeat(31),
    enrollment: {
      pair: { peer: { accountId: runtime.accountId, computerId: runtime.computerId, deviceId: randomUUID(), protocol: 1 },
        deviceRecord: randomUUID(), generation, daemonRelease: runtime.daemonRelease, clientRelease: 'é'.repeat(120) },
      endpoint: runtime.endpoint, server: runtime.serverCertificate, client: 'Y2VydA==', anchor: 'Y2VydA==',
      lease: { id: randomUUID(), issuedAt: now - 100, expiresAt: now + (index === 99 ? -1 : 1000),
        read: { settings: true as const } },
    },
  }));
  await writeFile(file, JSON.stringify({ version: 1, active, revoked: [] }), { mode: 0o600 });
  const entries = active.map(entry => entry.enrollment.pair);
  const ar = new Map<string, (typeof entries)[number]>(entries.map(pair => [pair.deviceRecord, pair]));
  const removals = new Set<string>([entries[0]!.deviceRecord, entries[98]!.deviceRecord]);
  const hostRecord = randomUUID();
  const app = createPairedLanEnrollmentControl({
    enabled: () => true,
    now: () => now,
    async authenticate(_context, role) {
      if (role === 'host') return { accountId: runtime.accountId, deviceRecord: hostRecord, generation };
    },
    async pairing(_account, record) {
      const pair = ar.get(record);
      if (pair && !removals.has(record)) return { host: hostRecord, generation, computerId: pair.peer.computerId,
        deviceId: pair.peer.deviceId, clientRelease: pair.clientRelease };
    },
    compatibility: () => undefined,
  });
  const statusRequests: string[] = [];
  const checked: string[] = [];
  let partialFailure = true;
  let pending = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname.replace('/api/paired-lan-enrollment', '');
    if (path === '/pending') pending++;
    const headers = new Headers(init?.headers);
    if (path === '/status') {
      const body = String(init?.body);
      statusRequests.push(body);
      headers.set('Content-Length', String(Buffer.byteLength(body)));
      if (partialFailure && statusRequests.length === 2) {
        const persisted = JSON.parse(await readFile(file, 'utf8')) as { revoked: string[] };
        assert.deepEqual(persisted.revoked, [generation + ':' + entries[0]!.deviceRecord]);
        return new Response(null, { status: 503 });
      }
    }
    const response = await app.request(path, { ...init, headers });
    if (path === '/status' && response.ok) {
      checked.push(...(JSON.parse(String(init?.body)) as typeof entries).map(pair => pair.deviceRecord));
    }
    return response;
  };
  const store = await PairedLanLeaseStore.open(directory);
  const service = pairedLanEnrollment({
    enabled: true, current: () => runtime, identity: () => hostCredential, store, apiUrl, fetch: fetcher, now: () => now,
    signal: new AbortController().signal, authorize: () => now + 1000, issue: async () => undefined,
  });
  assert.ok(Buffer.byteLength(JSON.stringify(entries)) > 28 * 1024);
  await service.refresh();
  assert.ok(statusRequests.length >= 3);
  assert.ok(statusRequests.every(body => Buffer.byteLength(body) <= 28 * 1024));
  assert.deepEqual(statusRequests.flatMap(body => (JSON.parse(body) as typeof entries).map(pair => pair.deviceRecord)),
    entries.slice(0, 99).map(pair => pair.deviceRecord));
  assert.equal(pending, 0);
  const reopened = await PairedLanLeaseStore.open(directory);
  assert.equal(reopened.allowed(entries[0]!), false);
  assert.equal(reopened.allowed(entries[98]!), false);
  assert.equal(reopened.allowed(entries[45]!), true);

  partialFailure = false;
  checked.length = 0;
  await service.refresh();
  assert.deepEqual(checked, entries.slice(0, 99).map(pair => pair.deviceRecord).filter(id => !removals.has(id)));
  assert.equal(pending, 1);

  const batches = statusRequests.length;
  now += 1000;
  await service.refresh();
  assert.equal(statusRequests.length, batches);
  assert.equal(pending, 2);
});
