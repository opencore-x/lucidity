import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { HOSTED_API_URL } from '@lucidity/shared';
import { publishHostReadSocket } from '@lucidity/shared/host-read-discovery';
import { hostReadPrincipal, type StoredHostRead } from './hostReadCredential.js';
import { DesktopHostReadEnrollment, HOST_READ_RENEW_LEAD_MS, type HostReadRegistration } from './hostReadEnrollment.js';
import type { ConnectionView } from './protocol.js';

const release = 'fixture-release';
const signIn = 'synthetic-desktop-sign-in';
const account = { id: '10000000-0000-4000-8000-000000000001', name: 'Synthetic', email: 'fixture@example.invalid' };
const peer = { accountId: account.id, deviceId: '20000000-0000-4000-8000-000000000001', computerId: 'fixture-daemon', protocol: 3 };
const link = { id: peer.computerId, proof: 'cd'.repeat(32) };
const registration = (): HostReadRegistration => ({ credential: signIn, deviceId: peer.deviceId, link, installationProof: 'bc'.repeat(32) });
const lease = 300_000;

function readyView(): ConnectionView {
  return { auth: 'signed-in', account, connected: true, workReady: true, localComputerId: peer.computerId,
    device: { id: peer.deviceId, name: 'Fixture', kind: 'desktop' },
    presence: { type: 'presence', daemonConnected: true, readOnly: true,
      computer: { id: peer.computerId, name: 'Fixture', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
      runtime: { protocol: peer.protocol, appVersion: '0.18.0', managedUpdates: 1 } } } as ConnectionView;
}

const stored = (expiresAt: number, token = 'aa'.repeat(32)): StoredHostRead =>
  ({ release, principal: hostReadPrincipal(signIn), credential: { peer, token, expiresAt } });

/** A private daemon socket whose /verify answers for offers the fake hosted control accepted. */
async function daemonSocket(t: TestContext) {
  const root = await mkdtemp('/private/tmp/lucidity-renewal.');
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'offline-reads');
  await mkdir(directory, { mode: 0o700 });
  const accepted = new Map<string, number>();
  let verifyDenied = false;
  const server = createServer((req, res) => {
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const expiresAt = token && accepted.get(createHash('sha256').update(token).digest('hex'));
    if (req.method !== 'POST' || req.url !== '/verify' || !expiresAt || verifyDenied) { res.writeHead(403).end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ peer, expiresAt }));
  });
  const socketPath = join(directory, `r-${randomBytes(4).toString('hex')}.sock`);
  server.listen({ path: socketPath, readableAll: false, writableAll: false });
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  await publishHostReadSocket(directory, socketPath);
  return { directory, accepted, denyVerification: () => { verifyDenied = true; } };
}

/** Real enrollment against a fake clock, hosted control and protected store. Timers and Date are mocked. */
function enrollment(t: TestContext, host: Awaited<ReturnType<typeof daemonSocket>>, initial?: StoredHostRead) {
  const state = { saved: initial, view: readyView(), credential: signIn, offers: [] as number[], status: 202,
    held: undefined as Promise<void> | undefined };
  const enrolling = new DesktopHostReadEnrollment({
    apiUrl: HOSTED_API_URL, release, directory: host.directory,
    store: {
      load: async () => state.saved && structuredClone(state.saved),
      save: async (value, current = () => true) => { if (current()) state.saved = structuredClone(value); },
      clear: async () => { state.saved = undefined; },
    },
    current: () => ({ view: state.view, credential: state.credential }),
    localLink: async () => link,
    // The daemon's poll lands inside the first verification delay.
    wait: async ms => { t.mock.timers.tick(ms); },
    fetch: async (_url, init) => {
      state.offers.push(Date.now());
      await state.held;
      const offer = JSON.parse(String(init?.body)) as { tokenDigest: string };
      if (state.status === 202) host.accepted.set(offer.tokenDigest, Date.now() + lease);
      return new Response(null, { status: state.status });
    },
  });
  t.after(() => enrolling.close());
  return { enrolling, state };
}

/** Real socket and file checks run between fake ticks; give them time to finish. */
async function settle(done: () => boolean) {
  for (let i = 0; i < 200_000 && !done(); i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(done(), 'enrollment did not settle');
}
/** Give socket and file checks 300 ms of real time before asserting that nothing happened. */
async function idle() {
  const started = performance.now();
  while (performance.now() - started < 300) await new Promise(resolve => setImmediate(resolve));
}

const darwin = { skip: process.platform !== 'darwin' };

test('a held grant renews before its expiry without a new registration', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(lease));
  await enrolling.update(registration());
  assert.deepEqual(state.offers, [], 'a grant with more than the renewal lead left is kept');
  t.mock.timers.tick(lease - HOST_READ_RENEW_LEAD_MS - 1);
  await idle();
  assert.deepEqual(state.offers, []);
  t.mock.timers.tick(1);
  await settle(() => state.saved?.credential.expiresAt !== lease);
  await idle();
  assert.deepEqual(state.offers, [lease - HOST_READ_RENEW_LEAD_MS]);
  // The new grant carries the daemon's own bound, not a local extension of the old one.
  const renewed = state.saved!.credential;
  assert.equal(renewed.expiresAt, lease - HOST_READ_RENEW_LEAD_MS + lease);
  assert.notEqual(renewed.token, 'aa'.repeat(32));
  assert.ok(renewed.expiresAt - HOST_READ_RENEW_LEAD_MS > Date.now(), 'the renewed grant is usable before the old one lapses');
  // And it schedules its own renewal.
  t.mock.timers.tick(renewed.expiresAt - HOST_READ_RENEW_LEAD_MS - Date.now());
  await settle(() => state.offers.length === 2 && state.saved?.credential.expiresAt !== renewed.expiresAt);
});

test('a restart with a partly used grant renews at once and a lapsed one waits for the hosted path', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(lease));
  const started = enrolling.update(registration());
  await started;
  assert.deepEqual(state.offers, [240_000]);
  assert.equal(state.saved?.credential.expiresAt, 240_000 + lease);
  // A registration refresh a minute later offers nothing: the new grant has its own renewal time.
  t.mock.timers.tick(60_000);
  await enrolling.update(registration());
  assert.equal(state.offers.length, 1);
});

test('hosted rejection clears the grant, a verification denial keeps its deadline, and neither renews', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const rejected = enrollment(t, host, stored(lease));
  rejected.state.status = 403;
  await rejected.enrolling.update(registration());
  assert.equal(rejected.state.saved, undefined);
  t.mock.timers.tick(lease);
  await rejected.enrolling.update(registration());
  assert.equal(rejected.state.offers.length, 1);

  t.mock.timers.setTime(240_000);
  host.denyVerification();
  const unverified = enrollment(t, host, stored(lease));
  await unverified.enrolling.update(registration());
  assert.equal(unverified.state.offers.length, 1);
  assert.deepEqual(unverified.state.saved, stored(lease), 'the old grant keeps its original hard expiry');
  t.mock.timers.tick(lease);
  await unverified.enrolling.update(registration());
  assert.equal(unverified.state.offers.length, 1);
});

test('a transient failure retries only until the held grant expires and never extends it', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(lease));
  state.status = 503;
  await enrolling.update(registration());
  for (let i = 1; i < 6; i++) {
    t.mock.timers.tick(15_000);
    await settle(() => state.offers.length >= Math.min(i + 1, 4));
    await idle();
  }
  assert.deepEqual(state.offers, [240_000, 255_000, 270_000, 285_000]);
  assert.deepEqual(state.saved, stored(lease));
});

test('renewal waits for a connected, ready view and stops on close, identity change or sign-out', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const host = await daemonSocket(t);
  const renewAt = lease - HOST_READ_RENEW_LEAD_MS;

  // Offline at the renewal time: nothing is offered and the grant is not extended.
  const offline = enrollment(t, host, stored(lease));
  await offline.enrolling.update(registration());
  offline.state.view = { ...readyView(), connected: false };
  t.mock.timers.tick(renewAt);
  await idle();
  assert.deepEqual(offline.state.offers, []);
  assert.deepEqual(offline.state.saved, stored(lease));
  // Reconnecting publishes the same registration again, which renews.
  offline.state.view = readyView();
  await offline.enrolling.update(registration());
  assert.deepEqual(offline.state.offers, [renewAt]);

  // Closed before the timer fires.
  t.mock.timers.setTime(0);
  const closed = enrollment(t, host, stored(lease));
  await closed.enrolling.update(registration());
  closed.enrolling.close();
  t.mock.timers.tick(lease);
  await idle();
  assert.deepEqual(closed.state.offers, []);

  // Another account clears the old grant and its timer.
  t.mock.timers.setTime(0);
  const switched = enrollment(t, host, stored(lease));
  await switched.enrolling.update(registration());
  switched.state.view = { ...readyView(), account: { ...account, id: '10000000-0000-4000-8000-000000000002' } };
  await switched.enrolling.update(undefined);
  t.mock.timers.tick(lease);
  await idle();
  assert.deepEqual(switched.state.offers, []);
  assert.equal(switched.state.saved, undefined);

  // Sign-out during an accepted renewal: the late reply saves nothing and schedules nothing.
  t.mock.timers.setTime(0);
  const late = enrollment(t, host, stored(lease));
  await late.enrolling.update(registration());
  let release!: () => void;
  late.state.held = new Promise(resolve => { release = resolve; });
  t.mock.timers.tick(renewAt);
  await settle(() => late.state.offers.length === 1);
  await late.enrolling.invalidate();
  release();
  await idle();
  assert.equal(late.state.saved, undefined);
  t.mock.timers.tick(lease);
  await idle();
  assert.equal(late.state.offers.length, 1);
});
