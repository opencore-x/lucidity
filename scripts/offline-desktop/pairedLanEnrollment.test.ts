import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign, X509Certificate, type KeyObject } from 'node:crypto';
import { once } from 'node:events';
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createPairedLanEnrollmentControl } from '../../apps/api/src/routes/pairedLanEnrollmentControl.js';
import { type LanEnrollment, PAIRED_LAN_LEASE_MS } from '../../packages/shared/dist/pairedLanEnrollment.js';
import { pairedLanClientEnrollment, type InstalledLanEnrollment, type LanClientSelection } from '../../packages/shared/dist/pairedLanClientEnrollment.js';
import { pairedLanClientStore } from '../../packages/shared/dist/pairedLanClientStore.js';
import { nodePairedLanReadClient } from '../../packages/shared/dist/pairedLanNode.js';
import { createPairedLanReadServer } from '../../apps/daemon/src/pairedLanReadServer.js';
import { ScopedComputerReads } from '../../apps/daemon/src/scopedReads.js';
import { opensslPairedLanIssuer } from '../../apps/daemon/src/pairedLan/certificates.js';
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
    issuer: opensslPairedLanIssuer({ openssl, directory, caCertificate, caKey: join(directory, 'ca.key'), serverCertificate }) };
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
  let badProof = false;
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
      if (rotateDuringIssuance) runtime.revision = 'host-rotated-during-signing';
      return result;
    },
    authorize: (_pair, scope) => JSON.stringify(scope) === JSON.stringify(read) ? permissionUntil : undefined });
  let permissionUntil = now + 12 * 60_000;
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
      await service.refresh();
      if (reselect) client.scope.deviceId = 'other';
      if (rotateDuringIssuance) now += 91_000;
    },
  });
  let enrollment = createClient();
  const reads = new ScopedComputerReads({ authority: () => runtime, now: () => now,
    config: () => { throw Error('This was a history-only lease.'); },
    history: () => ({ workers: [], checkout: { repoId: 'fixture', revision: '1', conversationId: 'history' } }),
  });
  async function startServer() {
    const server = createPairedLanReadServer({ cert: certs.server, key: certs.serverKey, clientCa: certs.ca,
      reads, session: fingerprint => service.session(fingerprint), now: () => now });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    runtime.endpoint.port = (server.address() as AddressInfo).port;
  }
  function transport(record: InstalledLanEnrollment, key?: KeyObject, pin?: string) {
    const issued = record.enrollment;
    return nodePairedLanReadClient({ ...issued.endpoint, serverCa: certificate(issued.anchor).toString(),
      serverFingerprint256: pin ?? certificate(issued.server).fingerprint256, clientCert: certificate(issued.client).toString(),
      clientKey: (key ?? keys.get(record.handle)!.privateKey).export({ type: 'pkcs8', format: 'pem' }).toString() },
    async () => ['127.0.0.1']);
  }

  await startServer();
  badProof = true;
  await enrollment.refresh();
  assert.equal(installs, 0);
  badProof = false;
  now++;
  await enrollment.refresh();
  const first = await enrollment.active();
  assert.ok(first);
  assert.equal(first.enrollment.lease.expiresAt, now + PAIRED_LAN_LEASE_MS);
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

  available = false;
  now += 250_000;
  await assert.rejects(enrollment.refresh()!, /Fixture control outage/);
  const offline = await issued.probe(peer, signal);
  assert.equal(offline.state, 'ready');
  assert.equal(offline.value.expiresAt, first.enrollment.lease.expiresAt);
  store = await PairedLanLeaseStore.open(certs.directory);
  service = host();
  assert.equal((await issued.probe(peer, signal)).state, 'ready');
  available = true;
  compatible = false;
  await enrollment.refresh();
  assert.equal(installs, 1);
  compatible = true;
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
  await enrollment.refresh();
  const third = await enrollment.active();
  assert.ok(third);
  assert.equal(third.enrollment.lease.expiresAt, permissionUntil);
  const revoked = transport(third);
  registered = false;
  await service.refresh();
  await enrollment.refresh();
  enrollment = createClient();
  assert.equal(await enrollment.active(), undefined);
  assert.ok(storedClient && JSON.stringify(storedClient).includes(third.enrollment.pair.deviceRecord));
  store = await PairedLanLeaseStore.open(certs.directory);
  service = host();
  registered = true;
  assert.equal(store.allowed(third.enrollment.pair), false);
  assert.equal(service.session(certificate(third.enrollment.client).fingerprint256), undefined);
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
