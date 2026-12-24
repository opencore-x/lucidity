import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { HOSTED_API_URL, SAME_HOST_OFFLINE_READ_MS } from '@lucidity/shared';
import { publishHostReadSocket } from '@lucidity/shared/host-read-discovery';
import { hostReadPrincipal, type StoredHostRead } from './hostReadCredential.js';
import { DesktopHostReadEnrollment, HOST_READ_RENEW_LEAD_MS, HOST_READ_RENEW_MS, type HostReadRegistration } from './hostReadEnrollment.js';
import type { ConnectionView } from './protocol.js';

const release = 'fixture-release';
const signIn = 'synthetic-desktop-sign-in';
const account = { id: '10000000-0000-4000-8000-000000000001', name: 'Synthetic', email: 'fixture@example.invalid' };
const peer = { accountId: account.id, deviceId: '20000000-0000-4000-8000-000000000001', computerId: 'fixture-daemon', protocol: 3 };
const link = { id: peer.computerId, proof: 'cd'.repeat(32) };
const registration = (): HostReadRegistration => ({ credential: signIn, deviceId: peer.deviceId, link, installationProof: 'bc'.repeat(32) });
const lease = SAME_HOST_OFFLINE_READ_MS;

function readyView(): ConnectionView {
  return { auth: 'signed-in', account, connected: true, workReady: true, localComputerId: peer.computerId,
    device: { id: peer.deviceId, name: 'Fixture', kind: 'desktop' },
    presence: { type: 'presence', daemonConnected: true, readOnly: true,
      computer: { id: peer.computerId, name: 'Fixture', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
      runtime: { protocol: peer.protocol, appVersion: '0.18.0', managedUpdates: 1 } } } as ConnectionView;
}

const stored = (expiresAt: number, token = 'aa'.repeat(32)): StoredHostRead =>
  ({ release, principal: hostReadPrincipal(signIn), credential: { peer, token, expiresAt } });

/** A private daemon socket whose /verify answers only for its single active grant. Like the daemon,
 * installing a grant renames grant.json into place, retires the previous bearer at once and only then
 * activates the new one. */
async function daemonSocket(t: TestContext) {
  const root = await mkdtemp('/private/tmp/lucidity-renewal.');
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'offline-reads');
  await mkdir(directory, { mode: 0o700 });
  let active: { digest: string; expiresAt: number } | undefined;
  let verifyDenied = false;
  const verifications: number[] = [];
  // Replies served to the next /verify requests before the grant check, to model a daemon's other answers.
  const replies: { status: number; body?: string }[] = [];
  const digest = (token: string) => createHash('sha256').update(token).digest('hex');
  const server = createServer((req, res) => {
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (req.url === '/verify') verifications.push(Date.now());
    const reply = req.url === '/verify' ? replies.shift() : undefined;
    if (reply) {
      res.writeHead(reply.status, { 'content-type': 'application/json' }).end(reply.body);
      return;
    }
    if (req.method !== 'POST' || req.url !== '/verify' || !token || !active || active.digest !== digest(token) || verifyDenied) {
      res.writeHead(403).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ peer, expiresAt: active.expiresAt }));
  });
  const socketPath = join(directory, `r-${randomBytes(4).toString('hex')}.sock`);
  server.listen({ path: socketPath, readableAll: false, writableAll: false });
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  await publishHostReadSocket(directory, socketPath);
  const writeGrant = async () => {
    const temporary = join(directory, `grant-${randomBytes(4).toString('hex')}.tmp`);
    await writeFile(temporary, '{}', { mode: 0o600 });
    await rename(temporary, join(directory, 'grant.json'));
  };
  return {
    directory, verifications, replies, activeDigest: () => active?.digest,
    /** Whether a read with this bearer would pass the daemon's grant check now. */
    accepts: (token?: string) => !!token && !!active && active.digest === digest(token) && active.expiresAt > Date.now(),
    /** Install a grant the way the daemon does. `activate: false` leaves the old bearer retired and the new one not yet live. */
    install: async (offer: { digest: string; expiresAt: number }, activate = true) => {
      active = undefined;
      await writeGrant();
      if (activate) active = offer;
    },
    activate: (offer: { digest: string; expiresAt: number }) => { active = offer; },
    seed: (token: string, expiresAt: number) => { active = { digest: digest(token), expiresAt }; },
    denyVerification: () => { verifyDenied = true; },
  };
}

type Offer = { digest: string; expiresAt: number; at: number };

/** Real enrollment against a fake clock, hosted control and protected store. Timers and Date are mocked.
 * The daemon polls `pollAfter` ms after the hosted control accepted an offer. */
function enrollment(t: TestContext, host: Awaited<ReturnType<typeof daemonSocket>>, initial?: StoredHostRead) {
  if (initial) host.seed(initial.credential.token, initial.credential.expiresAt);
  const state = { saved: initial, view: readyView(), credential: signIn, offers: [] as number[], status: 202,
    held: undefined as Promise<void> | undefined, pollAfter: 0, activate: true, offered: undefined as Offer | undefined,
    installed: undefined as Offer | undefined, installedAt: undefined as number | undefined, savedAt: undefined as number | undefined, waits: 0,
    onWait: undefined as (() => unknown) | undefined };
  const enrolling = new DesktopHostReadEnrollment({
    apiUrl: HOSTED_API_URL, release, directory: host.directory,
    store: {
      load: async () => state.saved && structuredClone(state.saved),
      save: async (value, current = () => true) => {
        if (!current()) return;
        state.saved = structuredClone(value);
        state.savedAt = Date.now();
      },
      clear: async () => { state.saved = undefined; },
    },
    current: () => ({ view: state.view, credential: state.credential }),
    localLink: async () => link,
    wait: async ms => {
      state.waits++;
      t.mock.timers.tick(ms);
      const offer = state.offered;
      if (offer && Date.now() - offer.at >= state.pollAfter) {
        state.offered = undefined;
        state.installed = offer;
        state.installedAt = Date.now();
        await host.install(offer, state.activate);
      }
      await state.onWait?.();
    },
    fetch: async (_url, init) => {
      state.offers.push(Date.now());
      await state.held;
      const offer = JSON.parse(String(init?.body)) as { tokenDigest: string };
      if (state.status === 202) state.offered = { digest: offer.tokenDigest, expiresAt: Date.now() + lease, at: Date.now() };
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

test('a held grant renews shortly after it was accepted without a new registration', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(lease));
  await enrolling.update(registration());
  assert.deepEqual(state.offers, [], 'a recently accepted grant is kept');
  t.mock.timers.tick(HOST_READ_RENEW_MS - 1);
  await idle();
  assert.deepEqual(state.offers, []);
  t.mock.timers.tick(1);
  await settle(() => state.saved?.credential.expiresAt !== lease);
  await idle();
  assert.deepEqual(state.offers, [HOST_READ_RENEW_MS]);
  // The new grant carries the daemon's own bound, not a local extension of the old one.
  const renewed = state.saved!.credential;
  assert.equal(renewed.expiresAt, HOST_READ_RENEW_MS + lease);
  assert.notEqual(renewed.token, 'aa'.repeat(32));
  assert.ok(renewed.expiresAt - Date.now() > lease - 1_000, 'the offline period restarts from the renewal');
  // And it schedules its own renewal.
  t.mock.timers.tick(HOST_READ_RENEW_MS);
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

test('a hosted rejection is final, while an unclaimed offer keeps the old deadline and is retried', darwin, async t => {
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
  // Unlike a hosted refusal, an unclaimed offer is made again.
  t.mock.timers.tick(15_000);
  await settle(() => unverified.state.offers.length === 2);
  unverified.enrolling.close();
  assert.deepEqual(unverified.state.saved, stored(lease));
});

test('a transient failure backs off to the renewal interval and never extends the held grant', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(300_000));
  state.status = 503;
  await enrolling.update(registration());
  const waits = [15_000, 30_000, 60_000, 120_000, HOST_READ_RENEW_MS, HOST_READ_RENEW_MS];
  for (const [i, wait] of waits.entries()) {
    t.mock.timers.tick(wait - 1);
    await idle();
    assert.equal(state.offers.length, i + 1);
    t.mock.timers.tick(1);
    await settle(() => state.offers.length === i + 2);
    await idle();
  }
  assert.deepEqual(state.saved, stored(300_000));
});

test('a claim made after the verification window is adopted while offline', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(lease));
  state.pollAfter = Number.POSITIVE_INFINITY;
  await enrolling.update(registration());
  assert.deepEqual(state.saved, stored(lease));
  state.view = { ...readyView(), connected: false };
  await host.install(state.offered!, true);
  assert.ok(!host.accepts(state.saved!.credential.token), 'the claim replaced the saved grant');
  t.mock.timers.tick(15_000);
  await settle(() => host.accepts(state.saved?.credential.token));
  assert.equal(state.saved!.credential.expiresAt, 240_000 + lease, 'the daemon alone sets the deadline');
  assert.equal(state.offers.length, 1);
});

test('renewal waits for a connected, ready view and stops on close, identity change or sign-out', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const host = await daemonSocket(t);
  const renewAt = HOST_READ_RENEW_MS;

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

for (const [poll, pollAfter] of [['early', 250], ['late', 18_000]] as const) {
  test(`the ${poll} daemon poll hands a renewal over within one install check`, darwin, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
    const host = await daemonSocket(t);
    const { enrolling, state } = enrollment(t, host, stored(lease));
    state.pollAfter = pollAfter;
    const old = state.saved!.credential.token;
    // A scoped read uses whatever the store holds at that moment.
    const reads: { at: number; ok: boolean }[] = [];
    state.onWait = () => { reads.push({ at: Date.now(), ok: host.accepts(state.saved?.credential.token) }); };
    await enrolling.update(registration());
    assert.deepEqual(state.offers, [240_000]);
    assert.notEqual(state.saved!.credential.token, old);
    assert.equal(state.saved!.credential.expiresAt, 240_000 + lease);
    assert.equal(state.installedAt, 240_000 + pollAfter);
    const handover = state.savedAt! - state.installedAt!;
    t.diagnostic(`${poll} poll: old bearer retired at +${pollAfter} ms, new one saved at +${state.savedAt! - 240_000} ms, ` +
      `${handover} ms without a usable grant, ${host.verifications.length} verification`);
    assert.equal(handover, 250);
    assert.deepEqual(host.verifications, [state.savedAt]);
    // Reads are sampled at each wait. Every read before the install uses the old grant; only the two
    // samples at either end of the 250 ms install check, before the save, fail.
    const failed = reads.filter(read => !read.ok).map(read => read.at - 240_000);
    assert.deepEqual(failed, [pollAfter, pollAfter + 250]);
    assert.ok(reads.filter(read => read.at - 240_000 < pollAfter).every(read => read.ok));
    assert.ok(host.accepts(state.saved!.credential.token));
  });
}

test('a grant file written before activation leaves the verdict to the scheduled check', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(lease));
  state.pollAfter = 250;
  state.activate = false;
  state.onWait = () => {
    // The daemon activates the grant after Desktop's early check saw a 403, before the 20 s check.
    if (state.installed && Date.now() - 240_000 >= 10_000) host.activate(state.installed);
  };
  await enrolling.update(registration());
  assert.equal(state.offers.length, 1);
  assert.deepEqual(host.verifications.map(at => at - 240_000), [500, 20_000]);
  assert.equal(state.savedAt, 260_000);
  assert.equal(state.saved!.credential.expiresAt, 240_000 + lease);
});

test('a renewal the daemon never activates keeps the original deadline and is offered again', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(lease));
  state.pollAfter = 250;
  // The daemon rewrites its grant file to revoke the offer and never activates it.
  state.activate = false;
  await enrolling.update(registration());
  assert.deepEqual(host.verifications.map(at => at - 240_000), [500, 20_000, 22_000, 24_000]);
  assert.deepEqual(state.saved, stored(lease));
  state.activate = true;
  t.mock.timers.tick(15_000);
  await settle(() => host.accepts(state.saved?.credential.token) && state.saved!.credential.token !== 'aa'.repeat(32));
  assert.equal(state.offers.length, 2);
});

test('sign-out between the install and verification saves nothing', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(lease));
  state.pollAfter = 250;
  state.onWait = async () => { if (state.installedAt) await enrolling.invalidate(); };
  await enrolling.update(registration());
  assert.equal(state.saved, undefined);
  assert.deepEqual(host.verifications, []);
  t.mock.timers.tick(lease);
  await idle();
  assert.equal(state.offers.length, 1);
});

for (const [name, reply] of [
  ['a 401', { status: 401 }],
  ['a 500', { status: 500 }],
  ['a malformed 200', { status: 200, body: JSON.stringify({ peer: { accountId: account.id }, expiresAt: 'soon' }) }],
] as const) {
  test(`${name} from the early check ends the offer even when the scheduled check would succeed`, darwin, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
    const host = await daemonSocket(t);
    const { enrolling, state } = enrollment(t, host, stored(lease));
    state.pollAfter = 250;
    host.replies.push(reply);
    await enrolling.update(registration());
    // The daemon installed and activated the offer, so a second /verify would have saved it.
    assert.equal(host.activeDigest(), state.installed?.digest);
    assert.deepEqual(host.verifications.map(at => at - 240_000), [500]);
    assert.deepEqual(state.saved, stored(lease), 'the held grant keeps its original deadline');
    t.mock.timers.tick(lease);
    await enrolling.update(registration());
    await idle();
    assert.equal(state.offers.length, 1);
    assert.equal(host.verifications.length, 1);
  });
}

test('an unreachable daemon at the early check still leaves the verdict to the scheduled check', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const { enrolling, state } = enrollment(t, host, stored(lease));
  state.pollAfter = 250;
  const locator = join(host.directory, 'socket');
  state.onWait = async () => {
    const elapsed = Date.now() - 240_000;
    // The socket locator is missing while the early check runs at +500 ms and is back for the 20 s check.
    if (elapsed === 250) await rename(locator, locator + '.away');
    if (elapsed === 20_000) await rename(locator + '.away', locator);
  };
  await enrolling.update(registration());
  assert.deepEqual(host.verifications.map(at => at - 240_000), [20_000]);
  assert.equal(state.savedAt, 260_000);
  assert.equal(state.saved!.credential.expiresAt, 240_000 + lease);
});

test('a daemon that grants only minutes is renewed before each expiry without looping', darwin, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 240_000 });
  const host = await daemonSocket(t);
  const short = 300_000;
  const { enrolling, state } = enrollment(t, host, stored(240_000 + HOST_READ_RENEW_LEAD_MS));
  // The fake daemon stamps each new grant with a day; hand Desktop the older daemon's shorter one instead.
  const install = host.install;
  host.install = (offer, activate) => install({ ...offer, expiresAt: offer.expiresAt - lease + short }, activate);
  await enrolling.update(registration());
  assert.equal(state.saved?.credential.expiresAt, 240_000 + short);
  t.mock.timers.tick(state.saved!.credential.expiresAt - HOST_READ_RENEW_LEAD_MS - Date.now() - 1);
  await idle();
  assert.equal(state.offers.length, 1);
  t.mock.timers.tick(1);
  await settle(() => state.offers.length === 2 && state.saved?.credential.expiresAt !== 240_000 + short);
});
