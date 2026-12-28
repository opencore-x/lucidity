import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPairedLanEnrollmentControl } from '../../apps/api/src/routes/pairedLanEnrollmentControl.js';
import { pairedLanIssuer } from '../../apps/daemon/src/pairedLan/certificates.js';
import { pairedLanEnrollment } from '../../apps/daemon/src/pairedLan/enrollment.js';
import { openLanIdentity } from '../../apps/daemon/src/pairedLan/identity.js';
import { PairedLanLeaseStore } from '../../apps/daemon/src/pairedLan/leaseStore.js';
import { buildPairedLanHelper } from '../../apps/desktop/scripts/build-paired-lan-helper.mjs';
import { pairedLanHelper } from '../../apps/desktop/src/pairedLanHelper.js';
import { desktopPairedLanProvisioning } from '../../apps/desktop/src/pairedLanProvisioning.js';
import type { LanClientSelection } from '@lucidity/shared/paired-lan-client-enrollment';
import { pairedLanReadClient, PairedLanReadError } from '@lucidity/shared/paired-lan-reads';

const apiUrl = 'https://api.lucidity.build';
const peer = { accountId: 'fixture-account', deviceId: 'desktop', computerId: 'fixture-computer', protocol: 1 };
const hostCredential = { credential: 'synthetic-host', installationProof: 'a'.repeat(64) };
const clientCredential = { credential: 'synthetic-client', installationProof: 'b'.repeat(64) };

test('a Secure Enclave key in the Desktop helper enrolls with the agent and reads over mutual TLS', {
  skip: process.platform !== 'darwin' && 'macOS only', timeout: 180_000,
}, async t => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'luci-lan-helper-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const executable = join(root, 'lucidity-lan-helper');
  buildPairedLanHelper(executable);
  const helper = () => {
    const value = pairedLanHelper(executable);
    t.after(value.close);
    return value;
  };
  const first = helper();
  try { await first.native.discard('probe', (await first.native.prepare()).handle); }
  catch {
    // The key is usable only while the screen is unlocked, and the helper reports both the same way.
    return t.skip(execFileSync('/usr/sbin/ioreg', ['-n', 'Root', '-d1'], { encoding: 'utf8' }).includes('"IOConsoleLocked" = Yes')
      ? 'The screen is locked, which refuses key creation.' : 'This Mac has no usable Secure Enclave.');
  }

  const identity = await openLanIdentity(root, 'c'.repeat(64));
  const generation = 'a'.repeat(64);
  const deviceRecord = randomUUID(), hostRecord = randomUUID();
  const read = { history: { repoId: 'fixture', revision: '1' } };
  const release = 'client-release';
  const app = createPairedLanEnrollmentControl({
    enabled: () => true,
    async authenticate(c, role) {
      const auth = c.req.header('Authorization');
      if (role === 'client' && auth === 'Bearer ' + clientCredential.credential) return { accountId: peer.accountId, deviceRecord };
      if (role === 'host' && auth === 'Bearer ' + hostCredential.credential)
        return { accountId: peer.accountId, deviceRecord: hostRecord, generation, computerId: peer.computerId };
    },
    async pairing() {
      return { generation, host: hostRecord, computerId: peer.computerId, deviceId: peer.deviceId, clientRelease: release };
    },
    compatibility: () => ({ protocol: peer.protocol, daemonRelease: 'daemon-release' }),
  });
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    return app.request(url.pathname.replace('/api/paired-lan-enrollment', '') + url.search || '/', init);
  };
  const controller = new AbortController();
  t.after(() => controller.abort());
  const { signal } = controller;
  const runtime = { ...peer, daemonRelease: 'daemon-release', generation, revision: 'initial',
    endpoint: { port: identity.port, hostname: identity.hostname }, serverCertificate: identity.serverCertificate };
  const host = pairedLanEnrollment({
    enabled: true, current: () => runtime, identity: () => hostCredential, signal, apiUrl, fetch: fetcher,
    store: await PairedLanLeaseStore.open(root), issue: pairedLanIssuer(identity.issuer),
    authorize: () => Date.now() + 12 * 60_000,
  });
  const listener = await host.startReads({
    enabled: true, address: '127.0.0.1', port: 0, identity: identity.tls,
    sources: {
      config: () => { throw Error('This lease covers history only.'); },
      history: async () => ({ workers: [], checkout: { repoId: 'fixture', revision: '1', conversationId: 'history' } }),
    },
  });
  assert.ok(listener);
  t.after(listener.close);
  runtime.endpoint.port = listener.port;

  const selection: LanClientSelection = { revision: '1', generation, scope: { ...peer }, daemonRelease: 'daemon-release',
    release, read, identity: clientCredential };
  const provisioning = (owner: ReturnType<typeof helper>) => desktopPairedLanProvisioning({
    enabled: true, apiUrl, signal, current: () => selection, fetch: fetcher, native: owner.native,
    directory: root,
    // Stands in for Electron safeStorage. The record holds public certificates and a dead-on-exit handle.
    encryption: { available: async () => true, encrypt: async value => Buffer.from(value),
      decrypt: async value => value.toString('utf8') },
    wait: async () => { await host.refresh(); },
  });
  const enrollment = provisioning(first);
  await enrollment.refresh();
  const active = await enrollment.active();
  assert.ok(active, 'The daemon issued a certificate for the enclave key and the helper installed it');
  assert.doesNotMatch(await readFile(join(root, 'paired-lan-enrollment.enc'), 'utf8'), /PRIVATE KEY/);

  const tampered = { ...active.enrollment, server: active.enrollment.anchor };
  assert.equal(await first.apply(active.handle, tampered), false, 'A certificate that is not the host leaf is refused');
  assert.equal(await first.apply(active.handle, active.enrollment), true);

  const target = active.enrollment.endpoint;
  const transport = first.transport(peer);
  const loopback = { ...transport, resolveLocal: async () => ['127.0.0.1'] };
  const probe = await pairedLanReadClient(target, loopback).probe(peer, signal);
  assert.equal(probe.state, 'ready');
  const history = { id: '01900000-0000-7000-8000-000000000099', kind: 'workspaces' as const,
    command: { action: 'history' as const, checkout: true as const, ...read.history } };
  const reply = await probe.value.read(history, signal);
  assert.equal(reply.state, 'ready');
  assert.equal((await probe.value.read({ kind: 'getConfig', id: history.id }, signal)).state, 'denied');

  const refused = (error: unknown) => error instanceof PairedLanReadError && error.code === 'denied';
  const send = (body: unknown, endpoint = { ...target, address: '127.0.0.1' }, scope = peer) =>
    first.transport(scope).post(endpoint, JSON.stringify(body), signal, 800);
  const probeBody = { kind: 'paired-lan-probe', scope: peer };
  assert.equal((await send(probeBody)).status, 200);
  // A send and a receipt go to their own path, which this listener was not given.
  const writeBody = { kind: 'paired-lan-send', binding: { scope: peer }, message: { body: 'x'.repeat(64 * 1024) } };
  assert.equal((await send(writeBody)).status, 404);
  assert.equal((await send({ ...writeBody, kind: 'paired-lan-receipt' })).status, 404);
  // The helper itself will not carry anything but these, to anywhere but the enrolled peer.
  await assert.rejects(send({ kind: 'paired-lan-read', binding: { scope: peer },
    request: { kind: 'workspaces', command: { action: 'send' } } }), refused);
  await assert.rejects(send(probeBody, { ...target, address: '8.8.8.8' }), refused);
  await assert.rejects(send(probeBody, { ...target, port: target.port === 65535 ? 1 : target.port + 1, address: '127.0.0.1' }), refused);
  await assert.rejects(send(probeBody, undefined, { ...peer, accountId: 'another' }), refused);
  await assert.rejects(first.transport(peer).resolveLocal('lucidity-ffffffffffffffff.local', signal), refused);

  await first.withdraw();
  await assert.rejects(send(probeBody), refused);
  // Withdrawal is this device's doing, so for a send it is never reported as the peer refusing.
  await assert.rejects(send(writeBody), error => error instanceof PairedLanReadError && error.code === 'failed');
  assert.equal((await pairedLanReadClient(target, loopback).probe(peer, signal)).state, 'denied');

  // A restarted helper has none of the keys, so the saved record is unusable until a fresh enrollment.
  first.close();
  const second = helper();
  const restarted = provisioning(second);
  assert.equal(await restarted.active(), undefined);
  assert.equal(await second.apply(active.handle, active.enrollment), false);
  await restarted.refresh();
  const renewed = await restarted.active();
  assert.ok(renewed && renewed.handle !== active.handle);
  assert.equal(await second.apply(renewed.handle, renewed.enrollment), true);
  const again = await pairedLanReadClient(renewed.enrollment.endpoint,
    { ...second.transport(peer), resolveLocal: async () => ['127.0.0.1'] }).probe(peer, signal);
  assert.equal(again.state, 'ready');
  assert.ok(new X509Certificate(Buffer.from(renewed.enrollment.client, 'base64')).publicKey
    .export({ format: 'der', type: 'spki' }).length > 0);
});
