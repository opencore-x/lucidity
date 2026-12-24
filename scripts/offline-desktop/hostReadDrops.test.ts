import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createHostReadControl } from '../../apps/api/src/room/hostReadControl.js';
import { HostReadGrants } from '../../apps/daemon/src/hostReads/grants.js';
import { startHostReadIpc } from '../../apps/daemon/src/hostReads/ipc.js';
import { hostReadLocalBinding, RelayHostReadEnrollment } from '../../apps/daemon/src/hostReads/relayEnrollment.js';
import { ScopedComputerReads } from '../../apps/daemon/src/scopedReads.js';
import { verifyOfferedHostRead } from '../../apps/desktop/src/hostReadClient.js';
import type { StoredHostRead } from '../../apps/desktop/src/hostReadCredential.js';
import { DesktopHostReadEnrollment } from '../../apps/desktop/src/hostReadEnrollment.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import { HOSTED_API_URL } from '../../packages/shared/src/constants.js';
import { SAME_HOST_OFFLINE_READ_MS } from '../../packages/shared/src/hostReadControl.js';
import type { ComputerRuntime } from '../../packages/shared/src/index.js';
import { account, computerId, devices } from './fixture.js';
import { key, link, readyView, release, signal } from './hostReadDesktop.js';
import { allowLocalSocket } from './no-network.mjs';

// Each drop costs real socket and disk work, so the suite replays 48. A working day is 168.
const DROPS = Number(process.env.LUCIDITY_REPLAY_DROPS ?? 48);
const SPACING = 171_000;
// The daemon polls every 15 s. The replay only keeps that pace where something can change.
const IDLE_POLL = 90_000;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const runtime = { protocol: 5, appVersion: '0.18.0', managedUpdates: 1, features: [] } as unknown as ComputerRuntime;

/** The real relay route, daemon enrollment and Desktop enrollment on one fake clock. Only the
 * network, the hosted account checks and protected storage are stand-ins. */
async function world(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  const root = await mkdtemp('/private/tmp/lucidity-host-read.');
  const state = { https: true, socket: true, removed: false, pairing: 'ab', saved: undefined as StoredHostRead | undefined,
    view: readyView(runtime) as ConnectionView, credential: key as string | undefined, issuedAt: 0 };
  const installation = () => ({ apiUrl: HOSTED_API_URL, apiKey: 'luc_pc_' + state.pairing.repeat(32), computerId,
    protocol: runtime.protocol, version: '0.18.0' });
  const binding = () => ({ ...hostReadLocalBinding(installation())!, accountId: account.id, deviceId: devices.host,
    desktop: '1'.repeat(64), desktopProof: hash('bc'.repeat(32)), hostProof: hash(link.proof), pairedAt: new Date(0).toISOString() });
  const api = () => createHostReadControl({
    enabled: () => true,
    desktop: async () => state.removed ? undefined : state.socket ? binding() : null,
    host: async c => c.req.header('authorization') === `Bearer ${installation().apiKey}`
      ? { accountId: account.id, principal: binding().host } : undefined,
    current: async () => state.removed ? false : state.socket ? true : null,
  });
  let relay = api();
  const request = async (init?: RequestInit) => {
    if (!state.https) throw Error('fixture connection dropped');
    return relay.request('/', init);
  };
  const grants = await HostReadGrants.open({ root, now: () => Date.now(), currentBinding: () => undefined,
    local: () => hostReadLocalBinding(installation()) });
  const daemon = new RelayHostReadEnrollment({ grants, installation, scope: () => ({ settings: true, conversations: true }),
    fetch: async (_url, init) => {
      const response = await request(init);
      if (response.status === 200) state.issuedAt = (await response.clone().json() as { issuedAt: number }).issuedAt;
      return response;
    } });
  const unused = async () => { throw Error('no reads in this replay'); };
  const ipc = await startHostReadIpc(grants, new ScopedComputerReads({ authority: () => undefined, config: unused, history: unused }));
  const forbid = allowLocalSocket(ipc.socketPath);
  t.after(async () => { forbid(); await ipc.close(); await rm(root, { recursive: true, force: true }); });

  const sleepers: { at: number; resolve(): void }[] = [];
  let nextPoll = Date.now();
  const desktop = new DesktopHostReadEnrollment({
    apiUrl: HOSTED_API_URL, release, directory: join(root, 'offline-reads'),
    store: {
      load: async () => structuredClone(state.saved),
      save: async (value, current = () => true) => { if (current()) state.saved = structuredClone(value); },
      clear: async () => { state.saved = undefined; },
    },
    current: () => ({ view: state.view, credential: state.credential }),
    localLink: async () => link,
    // Coarser than Desktop's 250 ms install checks, to keep a simulated day quick.
    wait: ms => new Promise<void>(resolve => { sleepers.push({ at: Date.now() + Math.max(ms, 1_000), resolve }); }),
    fetch: async (_url, init) => {
      const response = await request(init);
      // The daemon's next poll falls inside Desktop's verification window.
      nextPoll = Math.min(nextPoll, Date.now() + 7_000);
      return response;
    },
  });
  t.after(() => desktop.close());

  const inner = desktop as unknown as { pending?: unknown; adopting?: unknown };
  const settle = async () => {
    do { await new Promise(resolve => setImmediate(resolve)); }
    while (inner.adopting || (inner.pending && !sleepers.length));
  };
  const advance = async (to: number) => {
    for (;;) {
      await settle();
      const due = sleepers.filter(sleeper => sleeper.at <= Date.now());
      if (due.length) {
        for (const sleeper of due) sleepers.splice(sleepers.indexOf(sleeper), 1)[0]!.resolve();
        continue;
      }
      if (nextPoll <= Date.now()) {
        nextPoll = Date.now() + IDLE_POLL;
        await daemon.refresh(signal);
        continue;
      }
      if (Date.now() >= to) return;
      t.mock.timers.tick(Math.min(to, nextPoll, ...sleepers.map(sleeper => sleeper.at)) - Date.now());
    }
  };
  let registration = { credential: key, deviceId: devices.host, link, installationProof: 'bc'.repeat(32) };
  const publish = async () => { void desktop.update(state.credential ? registration : undefined); await settle(); };
  /** HTTPS returns `length` after the drop, the daemon's relay socket `lag` after that. */
  const drop = async (length: number, lag: number, restart = false) => {
    state.https = state.socket = false;
    state.view = { ...state.view, connected: false };
    await publish();
    await advance(Date.now() + length);
    if (restart) relay = api();
    state.https = true;
    // Desktop's view is ready again before the relay has seen the daemon's socket.
    state.view = { ...state.view, connected: true };
    registration = { ...registration };
    await publish();
    await advance(Date.now() + lag);
    state.socket = true;
    await publish();
  };
  const accepted = async (token = state.saved?.credential.token) => !!token &&
    (await verifyOfferedHostRead(ipc.socketPath, token, computerId, AbortSignal.timeout(3000))).status === 'ready';
  await publish();
  await advance(Date.now() + 60_000);
  assert.ok(await accepted(), 'enrolled before the first drop');
  return { state, desktop, advance, drop, publish, accepted, busy: () => !!inner.pending };
}

/** Median 4 s. Every 16th drop lasts over a minute, and the socket trails HTTPS by up to 20 s. */
const length = (i: number) => i % 16 === 15 ? 90_000 + i * 500 : 1_000 + (i * 5 % 7) * 1_000;
const lag = (i: number) => 2_000 + (i * 7 % 19) * 1_000;

const darwin = { skip: process.platform !== 'darwin' };

test(DROPS + ' short drops and an API restart keeps access, which still ends a day after the last renewal', darwin, async t => {
  const w = await world(t);
  const started = Date.now();
  let checked = 0;
  for (let i = 0; i < DROPS; i++) {
    await w.advance(started + (i + 1) * SPACING + (i * 37 % 101) * 1_000);
    await w.drop(length(i), lag(i), i === DROPS / 2);
    if (w.busy()) continue;
    checked++;
    assert.ok(await w.accepted(), `access was lost at drop ${i}`);
  }
  await w.advance(Date.now() + 10 * 60_000);
  assert.ok(await w.accepted(), 'access is held at the end');
  t.diagnostic(`access confirmed after ${checked} of ${DROPS} drops`);
  const { expiresAt } = w.state.saved!.credential;
  assert.equal(expiresAt, w.state.issuedAt + SAME_HOST_OFFLINE_READ_MS, 'only a renewal sets the deadline');
  assert.ok(Date.now() - w.state.issuedAt < 5 * 60_000, 'renewals continued to the end');
  // Offline for good from here.
  w.state.https = w.state.socket = false;
  w.state.view = { ...w.state.view, connected: false };
  t.mock.timers.setTime(expiresAt - 1);
  assert.ok(await w.accepted());
  t.mock.timers.setTime(expiresAt);
  assert.ok(!await w.accepted());
});

for (const [name, end] of [
  ['device removal', (w: Awaited<ReturnType<typeof world>>) => { w.state.removed = true; }],
  ['sign-out', (w: Awaited<ReturnType<typeof world>>) => {
    w.state.credential = undefined;
    w.state.view = { ...w.state.view, auth: 'signed-out' };
  }],
  ['pairing replacement', (w: Awaited<ReturnType<typeof world>>) => {
    w.state.pairing = 'ef';
    const presence = w.state.view.presence!;
    w.state.view = { ...w.state.view, presence: { ...presence,
      computer: { ...presence.computer!, pairedAt: new Date(1).toISOString() } } };
  }],
] as const) {
  test(`${name} during the drops still ends access`, darwin, async t => {
    const w = await world(t);
    for (let i = 0; i < 4; i++) { await w.advance(Date.now() + 200_000); await w.drop(length(i), lag(i)); }
    const before = w.state.saved!.credential.token;
    assert.ok(await w.accepted(before));
    end(w);
    for (let i = 4; i < 8; i++) { await w.drop(length(i), lag(i)); await w.advance(Date.now() + 200_000); }
    // Sign-out empties Desktop's store and leaves the daemon's grant alone, as before.
    if (name !== 'sign-out') assert.ok(!await w.accepted(before), 'the earlier grant is refused');
    // A replaced pairing may enroll afresh; removal and sign-out leave nothing.
    if (name !== 'pairing replacement') assert.equal(w.state.saved, undefined);
  });
}
