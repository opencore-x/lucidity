import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { DesktopConnection } from '../../apps/desktop/src/connection.js';
import { ComputerSettingsService, type ComputerSettingsState } from '../../apps/desktop/src/computerSettings.js';
import type { HostReadRequest } from '../../apps/desktop/src/hostReadClient.js';
import { HostReadCredentialFile } from '../../apps/desktop/src/hostReadCredential.js';
import { DesktopHostReadEnrollment, HOST_READ_RENEW_LEAD_MS } from '../../apps/desktop/src/hostReadEnrollment.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import { SupervisedHostReads } from '../../apps/desktop/src/supervisedHostReads.js';
import { CodeReadRoutes } from '../../packages/shared/src/codeReadRoutes.js';
import { HOSTED_API_URL } from '../../packages/shared/src/constants.js';
import type { ComputerRuntime } from '../../packages/shared/src/index.js';
import { account, computerId, devices, leaseMs, repoId } from './fixture.js';
import { allowLocalSocket, attempted } from './no-network.mjs';
import { daemon } from './transport.js';

const release = 'fixture-release';
const key = 'luc_pc_' + 'b'.repeat(64);
const link = { id: computerId, proof: 'cd'.repeat(32) };
const signal = new AbortController().signal;
let serial = 0;
const history = (): HostReadRequest => ({ id: `01900000-0000-7000-8000-${String(++serial).padStart(12, '0')}`, kind: 'workspaces',
  command: { action: 'history', checkout: true, repoId, revision: '1' } });
// The fixture replaces Keychain with a sentinel. Reads fail while it reports itself locked.
let locked = false;
const encryption = {
  available: async () => !locked,
  encrypt: async (value: string) => Buffer.from(value, 'utf8').reverse(),
  decrypt: async (data: Buffer) => Buffer.from(data).reverse().toString('utf8'),
};

/** A Desktop profile that signed in and paired earlier: saved sign-in, device identity and the daemon's
 * local endpoint files. It has no preview cache and nothing from the hosted service. */
async function pairedProfile(home: string, savedKey = key) {
  const directory = await mkdtemp(join(home, 'desktop-'));
  await writeFile(join(directory, 'desktop-device-id'), devices.host, { mode: 0o600 });
  await writeFile(join(directory, 'device-profile.json'), JSON.stringify({ name: 'Synthetic desktop', kind: 'desktop' }));
  await writeFile(join(directory, 'desktop-account.enc'), await encryption.encrypt(JSON.stringify({
    apiUrl: HOSTED_API_URL, id: randomUUID(), code: 'A'.repeat(24), expiresAt: new Date(0).toISOString(),
    secret: 'a'.repeat(64), key: savedKey, account,
  })), { mode: 0o600 });
  return directory;
}

const readyView = (runtime: ComputerRuntime): ConnectionView => ({ auth: 'signed-in', account, connected: true, workReady: true,
  localComputerId: computerId, device: { id: devices.host, name: 'Synthetic desktop', kind: 'desktop' },
  presence: { type: 'presence', daemonConnected: true, readOnly: true,
    computer: { id: computerId, name: 'Fixture', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
    runtime: { ...runtime, appVersion: '0.18.0', managedUpdates: 1 } } });

async function enroll(host: ReturnType<typeof daemon>, profile: string, directory: string, runtime: ComputerRuntime) {
  const view = readyView(runtime);
  let elapsed = 0, polls = 0;
  const enrollment = new DesktopHostReadEnrollment({
    store: new HostReadCredentialFile(profile, encryption), release, directory, apiUrl: HOSTED_API_URL,
    current: () => ({ view, credential: key }), localLink: async () => link,
    // The daemon's next relay poll lands inside Desktop's first verification delay.
    wait: async milliseconds => {
      elapsed += milliseconds;
      if (elapsed >= 18_000 && !polls) {
        polls++;
        assert.equal(await host.call({ kind: 'host-read-poll' }), 'ready');
      }
    },
    fetch: async (_url, options) => {
      const headers = { ...options?.headers as Record<string, string>, Authorization: 'fixture-desktop' };
      return new Response(null, { status: await host.call<number>({ kind: 'host-read-offer', headers, body: String(options?.body) }) });
    },
  });
  try {
    await enrollment.update({ credential: key, deviceId: devices.host, link, installationProof: 'bc'.repeat(32) });
  } finally { enrollment.close(); }
  assert.equal(polls, 1);
}

async function startDaemon(t: TestContext, home: string, grantRoot: string, generation: number, wallClock = true) {
  const root = await mkdtemp(join(home, 'host-read-'));
  await writeFile(join(root, 'seed.json'), JSON.stringify({ generation, revision: '1', grants: {}, wallClock }), { mode: 0o600 });
  const host = daemon(root);
  const response = await host.call<{ socketPath: string; runtime: ComputerRuntime }>({ kind: 'host-read-start', grantRoot });
  const stopAllowing = allowLocalSocket(response.socketPath);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try { await host.close(); } finally { stopAllowing(); }
  };
  t.after(close);
  return { host, runtime: response.runtime, close };
}

function startDesktop(t: TestContext, profile: string, directory: string, options: { release?: string } = {}) {
  const desktop = new DesktopConnection({
    directory: profile, apiUrl: HOSTED_API_URL, webUrl: 'https://lucidity.build', name: 'Synthetic desktop',
    release: options.release ?? release, hostReadDirectory: directory, encryption,
    openBrowser: async () => assert.fail('Opening a browser would need the hosted service'), emit: () => {},
  });
  t.after(() => desktop.close());
  // Count reads handed to the relay adapter. Denied and unavailable local reads must never reach it.
  const relayReads = { count: 0 };
  const routes = desktop.codeReadRoutes, read = routes.read.bind(routes);
  t.mock.method(routes, 'read', (input: Parameters<typeof read>[0], relay: Parameters<typeof read>[1], abort?: AbortSignal) =>
    read(input, { pair: () => relay.pair(), read: request => { relayReads.count++; return relay.read(request); } }, abort));
  return { desktop, relayReads, settings: new ComputerSettingsService(desktop, desktop.hostReads) };
}

async function readPair(started: ReturnType<typeof startDesktop>, generation: number) {
  const config = await started.settings.call('computerSettings') as ComputerSettingsState;
  assert.equal(config.computerId, computerId);
  assert.equal(config.config.machineName, 'Daemon fixture ' + generation);
  assert.doesNotMatch(JSON.stringify(config), /synthetic-daemon-secret|synthetic-oauth-secret/);
  const result = await started.desktop.hostReads!.read(history(), signal);
  assert.equal(result.status, 'ready');
  assert.equal(result.response.kind, 'workspaces');
  assert.equal(result.response.snapshot.checkout?.revision, '1');
  assert.ok(result.response.snapshot.runs?.some(run => run.frames.some(frame => frame.text === 'Saved reply ' + generation)));
}

const percentile = (values: number[], p: number) => +[...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]!.toFixed(2);

test('a paired Desktop reads current Settings and history from the daemon after cold restarts, without the hosted service',
  { skip: process.platform !== 'darwin' }, async t => {
    const home = process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT!;
    const grantRoot = await mkdtemp('/private/tmp/lucidity-host-read.');
    t.after(() => rm(grantRoot, { recursive: true, force: true }));
    const directory = join(grantRoot, 'offline-reads');
    // The daemon's local endpoint files name the computer. Desktop reads them, never the network.
    await mkdir(join(home, '.lucidity'), { recursive: true, mode: 0o700 });
    await writeFile(join(home, '.lucidity', 'editor-endpoint.json'), JSON.stringify({ version: 1, computerId, port: 9 }), { mode: 0o600 });
    await writeFile(join(home, '.lucidity', 'chat-token'), '0'.repeat(48), { mode: 0o600 });
    const profile = await pairedProfile(home);
    const hostedBefore = new Map(attempted as Map<string, number>);

    // Late enrollment: a Desktop that starts before its grant exists reads nothing locally, then
    // picks up the grant the daemon persisted after its relay poll without restarting.
    const first = await startDaemon(t, home, grantRoot, 1);
    const early = startDesktop(t, profile, directory);
    await early.desktop.start();
    assert.equal(early.desktop.view.auth, 'signed-in');
    assert.equal(early.desktop.view.connected, false);
    assert.equal((await early.desktop.hostReads!.read(history(), signal)).status, 'unavailable');
    await assert.rejects(early.settings.call('computerSettings'), /offline/);
    await enroll(first.host, profile, directory, first.runtime);
    await readPair(early, 1);
    assert.equal(early.relayReads.count, 0);
    early.desktop.close();
    await first.close();

    // Cold restart of both processes with changed daemon data and the saved grant only.
    const second = await startDaemon(t, home, grantRoot, 2);
    const coldStarted = performance.now();
    const cold = startDesktop(t, profile, directory);
    await cold.desktop.start();
    const startupMs = performance.now() - coldStarted;
    await readPair(cold, 2);
    const coldMs = performance.now() - coldStarted;
    const warm: number[] = [];
    for (let i = 0; i < 20; i++) {
      const pairStarted = performance.now();
      await readPair(cold, 2);
      warm.push(performance.now() - pairStarted);
    }
    // Repeated reconnect attempts keep the saved grant and the reads.
    for (let i = 0; i < 3; i++) { cold.desktop.resume(); await cold.desktop.refreshLocalComputer(); }
    await stat(join(profile, 'host-read.enc'));
    await readPair(cold, 2);

    // Cancelling a held history read denies only that read.
    const before = await second.host.call<{ historyReads: number }>({ kind: 'state' });
    await second.host.call({ kind: 'change', change: 'hold-history' });
    const cancel = new AbortController();
    const held = cold.desktop.hostReads!.read(history(), cancel.signal);
    try {
      let reached = false;
      for (let i = 0; i < 200 && !reached; i++) {
        reached = (await second.host.call<{ historyReads: number }>({ kind: 'state' })).historyReads > before.historyReads;
        if (!reached) await new Promise(resolve => setTimeout(resolve, 5));
      }
      // Abort only once the daemon is holding this read, so the denial comes from cancellation.
      assert.ok(reached, 'The held history read did not reach the daemon');
      cancel.abort();
      assert.equal((await held).status, 'denied');
    } finally { await second.host.call({ kind: 'change', change: 'release' }); }
    await readPair(cold, 2);

    // Locked protected storage: neither the sign-in nor the grant can be read, and nothing falls back.
    locked = true;
    try {
      const lockedDesktop = startDesktop(t, profile, directory);
      await lockedDesktop.desktop.start();
      assert.equal(lockedDesktop.desktop.view.auth, 'signed-out');
      assert.equal((await lockedDesktop.desktop.hostReads!.read(history(), signal)).status, 'denied');
      await assert.rejects(lockedDesktop.settings.call('computerSettings'), /sign/i);
      assert.equal(lockedDesktop.relayReads.count, 0);
      lockedDesktop.desktop.close();
    } finally { locked = false; }
    await stat(join(profile, 'host-read.enc'));

    // A different saved sign-in and a different Desktop release are each refused for this grant.
    const otherAccount = await pairedProfile(home, 'luc_pc_' + 'c'.repeat(64));
    await cp(join(profile, 'host-read.enc'), join(otherAccount, 'host-read.enc'), { mode: 0 });
    const replaced = startDesktop(t, otherAccount, directory);
    await replaced.desktop.start();
    assert.equal((await replaced.desktop.hostReads!.read(history(), signal)).status, 'denied');
    await assert.rejects(replaced.settings.call('computerSettings'), /could not be verified/);
    const downgraded = startDesktop(t, profile, directory, { release: 'older-release' });
    await downgraded.desktop.start();
    assert.equal((await downgraded.desktop.hostReads!.read(history(), signal)).status, 'denied');
    for (const other of [replaced, downgraded]) { assert.equal(other.relayReads.count, 0); other.desktop.close(); }

    // An expired grant is refused before it reaches the daemon.
    const saved = await new HostReadCredentialFile(profile, encryption).load();
    assert.ok(saved);
    t.mock.timers.enable({ apis: ['Date'], now: saved.credential.expiresAt });
    try { assert.equal((await cold.desktop.hostReads!.read(history(), signal)).status, 'denied'); }
    finally { t.mock.timers.reset(); }
    await readPair(cold, 2);

    // Revocation is final and survives a daemon restart.
    await second.host.call({ kind: 'host-read-revoke' });
    assert.equal((await cold.desktop.hostReads!.read(history(), signal)).status, 'denied');
    await assert.rejects(cold.settings.call('computerSettings'), /could not be verified/);
    cold.desktop.close();
    await second.close();
    const third = await startDaemon(t, home, grantRoot, 3);
    const revoked = startDesktop(t, profile, directory);
    await revoked.desktop.start();
    assert.equal((await revoked.desktop.hostReads!.read(history(), signal)).status, 'denied');

    // Sign-out clears the grant even though the hosted revocation cannot be reached.
    await assert.rejects(revoked.desktop.signOut());
    await assert.rejects(stat(join(profile, 'host-read.enc')), { code: 'ENOENT' });
    assert.notEqual((await revoked.desktop.hostReads!.read(history(), signal)).status, 'ready');
    for (const started of [cold, revoked]) assert.equal(started.relayReads.count, 0);
    revoked.desktop.close();
    await third.close();

    const counts = attempted as Map<string, number>;
    const hosted = Object.fromEntries([...counts].map(([kind, count]) => [kind, count - (hostedBefore.get(kind) ?? 0)] as const)
      .filter(([, count]) => count > 0));
    t.diagnostic(JSON.stringify({ startupMs: +startupMs.toFixed(2), coldMs: +coldMs.toFixed(2), warmPairs: warm.length,
      p50Ms: percentile(warm, 0.5), p95Ms: percentile(warm, 0.95), refusedHostedAttempts: hosted }));
  });

test('a renewal hands same-computer reads to the new grant after early and late daemon polls, sign-out and revocation',
  { skip: process.platform !== 'darwin' }, async t => {
    const home = process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT!;
    const grantRoot = await mkdtemp('/private/tmp/lucidity-host-read.');
    t.after(() => rm(grantRoot, { recursive: true, force: true }));
    const directory = join(grantRoot, 'offline-reads');
    // The daemon and Desktop share this clock, so a renewal window is reached without waiting minutes.
    const { host, runtime } = await startDaemon(t, home, grantRoot, 1, false);
    let clock = 0;
    const setClock = async (at: number) => { clock = at; await host.call({ kind: 'clock', at }); };
    const store = new HostReadCredentialFile(await mkdtemp(join(home, 'renewal-')), encryption);
    const view = readyView(runtime);
    const routes = new CodeReadRoutes(() => clock);
    let relayReads = 0;
    const reader = new SupervisedHostReads({ directory, store, routes, release, view: () => view, credential: () => key, now: () => clock,
      route: (request, abort) => routes.read(request, { pair: () => undefined, read: async () => {
        relayReads++;
        return { state: 'unavailable' };
      } }, abort) });
    // A real scoped history read through the private socket with whatever grant Desktop holds.
    const read = async () => (await reader.read(history(), signal)).status;
    const handovers: Record<string, number> = {};

    /** One offer. The daemon polls (or revokes) once `pollAfter` ms of Desktop's verification wait have passed,
     * and a scoped read runs after every wait. */
    async function renew(pollAfter: number, options: { revoke?: boolean; afterPoll?: (enrolling: DesktopHostReadEnrollment) => Promise<void> } = {}) {
      const before = await store.load();
      const reads: { at: number; status: string }[] = [];
      let elapsed = 0, polledAt: number | undefined, polledMs = 0;
      const enrolling = new DesktopHostReadEnrollment({ store, release, directory, apiUrl: HOSTED_API_URL,
        current: () => ({ view, credential: key }), localLink: async () => link, now: () => clock,
        wait: async ms => {
          elapsed += ms;
          if (polledAt === undefined && elapsed >= pollAfter) {
            if (options.revoke) assert.equal(await host.call({ kind: 'host-read-revoke' }), true);
            else assert.equal(await host.call({ kind: 'host-read-poll' }), 'ready');
            polledAt = elapsed;
            polledMs = performance.now();
            await options.afterPoll?.(enrolling);
          }
          reads.push({ at: elapsed, status: await read() });
        },
        fetch: async (_url, init) => {
          const headers = { ...init?.headers as Record<string, string>, Authorization: 'fixture-desktop' };
          return new Response(null, { status: await host.call<number>({ kind: 'host-read-offer', headers, body: String(init?.body) }) });
        },
      });
      try { await enrolling.update({ credential: key, deviceId: devices.host, link, installationProof: 'bc'.repeat(32) }); }
      finally { enrolling.close(); }
      return { before, after: await store.load(), reads, elapsed, polledAt, realMs: performance.now() - polledMs };
    }
    const failedAt = (reads: { at: number; status: string }[]) => reads.filter(read => read.status !== 'ready').map(read => read.at);

    // First grant, then a late and an early poll for each renewal. The old bearer stops working at the poll.
    const first = await renew(18_000);
    assert.equal(first.after?.credential.expiresAt, leaseMs);
    assert.equal(await read(), 'ready');
    for (const [poll, pollAfter] of [['late', 18_000], ['early', 250]] as const) {
      const held = (await store.load())!.credential;
      await setClock(held.expiresAt - HOST_READ_RENEW_LEAD_MS);
      assert.equal(await read(), 'ready');
      const renewed = await renew(pollAfter);
      assert.equal(renewed.polledAt, pollAfter);
      assert.notEqual(renewed.after?.credential.token, held.token);
      assert.equal(renewed.after?.credential.expiresAt, clock + leaseMs);
      // Desktop verifies one 250 ms install check after the poll; the sample at each end of it is the only failure.
      assert.equal(renewed.elapsed, pollAfter + 250);
      assert.deepEqual(failedAt(renewed.reads), [pollAfter, pollAfter + 250]);
      assert.equal(await read(), 'ready');
      handovers[poll] = +renewed.realMs.toFixed(2);
    }

    // Sign-out after the daemon installed the new grant: nothing is saved and reads stop.
    let held = (await store.load())!.credential;
    await setClock(held.expiresAt - HOST_READ_RENEW_LEAD_MS);
    const signedOut = await renew(250, { afterPoll: enrolling => enrolling.invalidate() });
    assert.equal(signedOut.after, undefined);
    assert.ok(signedOut.reads.filter(read => read.at >= 250).every(read => read.status !== 'ready'));
    assert.notEqual(await read(), 'ready');

    // Revocation during a renewal: refused at the scheduled check, the held grant keeps its deadline and reads stop.
    await renew(18_000);
    held = (await store.load())!.credential;
    await setClock(held.expiresAt - HOST_READ_RENEW_LEAD_MS);
    assert.equal(await read(), 'ready');
    const refused = await renew(250, { revoke: true });
    assert.deepEqual(refused.after, refused.before);
    assert.equal(refused.elapsed, 20_000);
    assert.equal(failedAt(refused.reads)[0], 250);
    assert.equal(await read(), 'denied');
    assert.equal(relayReads, 0);
    t.diagnostic(JSON.stringify({ handoverMs: handovers }));
  });
