import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { DesktopConnection } from '../../apps/desktop/src/connection.js';
import type { HostReadRequest } from '../../apps/desktop/src/hostReadClient.js';
import { DesktopHostReadEnrollment } from '../../apps/desktop/src/hostReadEnrollment.js';
import { HostReadCredentialFile } from '../../apps/desktop/src/hostReadCredential.js';
import { selectOfflineConversation } from '../../apps/desktop/src/offlineDiscovery.js';
import { SupervisedHostReads } from '../../apps/desktop/src/supervisedHostReads.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import { CodeReadRoutes } from '../../packages/shared/src/codeReadRoutes.js';
import { HOSTED_API_URL } from '../../packages/shared/src/constants.js';
import type { ComputerRuntime } from '../../packages/shared/src/index.js';
import { account, computerId, devices, repoId } from './fixture.js';
import { allowLocalSocket, attempted } from './no-network.mjs';
import { daemon } from './transport.js';

const release = 'fixture-release';
const signIn = 'synthetic-desktop-sign-in';
const encryption = {
  available: async () => true,
  encrypt: async (value: string) => Buffer.from(value, 'utf8').reverse(),
  decrypt: async (data: Buffer) => Buffer.from(data).reverse().toString('utf8'),
};
const percentile = (samples: number[], p: number) => [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * p) - 1]!;
const history = (revision: string): HostReadRequest => ({
  id: '01900000-0000-7000-8000-0000000000d1', kind: 'workspaces', command: { action: 'history', checkout: true, repoId, revision },
});

async function waitForHistory(host: ReturnType<typeof daemon>, before: number) {
  for (let i = 0; i < 200; i++) {
    if ((await host.call<{ historyReads: number }>({ kind: 'state' })).historyReads > before) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('The read did not reach the daemon');
}

test('a Desktop with no saved workspace discovers its granted conversation and reads it after restarts', { skip: process.platform !== 'darwin' }, async t => {
  const grantRoot = await mkdtemp('/private/tmp/lucidity-host-read.');
  t.after(() => rm(grantRoot, { recursive: true, force: true }));
  const home = process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT!;
  const desktopRoot = await mkdtemp(join(home, 'desktop-discovery-'));
  const openFile = () => new HostReadCredentialFile(desktopRoot, encryption);
  const hostedBefore = new Map(attempted as Map<string, number>);
  const coldMs: number[] = [];
  const warm: number[] = [];

  // Generation 3 models a Main conversation cleared on the computer: its revision moves past the grant.
  for (const generation of [1, 2, 3]) {
    const root = await mkdtemp(join(home, 'discovery-'));
    const dataRevision = generation === 3 ? '2' : '1';
    await writeFile(join(root, 'seed.json'), JSON.stringify({ generation, revision: dataRevision, grants: {} }), { mode: 0o600 });
    const started = performance.now();
    const host = daemon(root);
    let stopAllowing: (() => void) | undefined;
    try {
      const response = await host.call<{ socketPath: string; runtime: ComputerRuntime }>({ kind: 'host-read-start', grantRoot });
      stopAllowing = allowLocalSocket(response.socketPath);
      if (generation === 1) {
        // Persist a grant through the real enrollment, relay control and daemon poll. Its scope is Main at revision 1.
        const view: ConnectionView = { auth: 'signed-in', account, connected: true, workReady: true, localComputerId: computerId,
          device: { id: devices.host, name: 'Fixture', kind: 'desktop' },
          presence: { type: 'presence', daemonConnected: true, readOnly: true,
            computer: { id: computerId, name: 'Fixture', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
            runtime: { ...response.runtime, appVersion: '0.18.0', managedUpdates: 1 } } };
        const link = { id: computerId, proof: 'cd'.repeat(32) };
        const store = openFile();
        let elapsed = 0;
        const enrollment = new DesktopHostReadEnrollment({
          store, release, directory: join(grantRoot, 'offline-reads'), apiUrl: HOSTED_API_URL,
          current: () => ({ view, credential: signIn }), localLink: async () => link, now: () => 0,
          wait: async ms => {
            elapsed += ms;
            if (elapsed >= 18_000) assert.equal(await host.call({ kind: 'host-read-poll' }), 'ready');
          },
          fetch: async (_url, options) => {
            const headers = { ...options?.headers as Record<string, string>, Authorization: 'fixture-desktop' };
            return new Response(null, { status: await host.call<number>({ kind: 'host-read-offer', headers, body: String(options?.body) }) });
          },
        });
        await enrollment.update({ credential: signIn, deviceId: devices.host, link, installationProof: 'bc'.repeat(32) });
        enrollment.close();
        assert.ok(await store.load());
      }

      // Every generation starts a new reader with nothing cached: no repository, Worker or revision.
      let desktopSignIn = signIn;
      let now = 0;
      let relayReads = 0;
      const view: ConnectionView = { auth: 'signed-in', account, connected: false, presence: null,
        device: { id: devices.host, name: 'Fixture', kind: 'desktop' } };
      const routes = new CodeReadRoutes(() => now);
      const reader = new SupervisedHostReads({
        directory: join(grantRoot, 'offline-reads'), store: openFile(), routes, release,
        view: () => view, credential: () => desktopSignIn, now: () => now,
        route: (request, signal) => routes.read(request, { pair: () => undefined, read: async () => {
          relayReads++;
          return { state: 'unavailable' };
        } }, signal),
      });
      const select = (signal = new AbortController().signal) => selectOfflineConversation(reader, { signal });
      const before = await host.call<Record<string, unknown>>({ kind: 'state' });

      if (generation === 3) {
        // Main was cleared to revision 2 after the grant: the new revision is listed and the old one refused.
        const cleared = await select();
        assert.ok(cleared.status === 'ready');
        assert.deepEqual(cleared.selection, { repoId, label: 'Main', revision: '2' });
        assert.equal((await reader.read(history('1'), new AbortController().signal)).status, 'denied');
        assert.equal((await reader.read(history('2'), new AbortController().signal)).status, 'ready');
        await host.call({ kind: 'host-read-revoke' });
        assert.deepEqual(await select(), { status: 'denied' });
      } else {
        const result = await select();
        coldMs.push(performance.now() - started);
        assert.equal(result.status, 'ready');
        assert.ok(result.status === 'ready');
        assert.deepEqual(result.selection, { repoId, label: 'Main', revision: '1' });
        assert.equal(result.history.checkout?.revision, '1');
        assert.ok(result.history.runs?.some(run => run.frames.some(frame => frame.text === 'Saved reply ' + generation)));
        assert.doesNotMatch(JSON.stringify(result.selection), /\/(Users|private|tmp)\//);

        if (generation === 2) {
          for (let i = 0; i < 20; i++) {
            const time = performance.now();
            const status = (await select()).status;
            const elapsed = performance.now() - time;
            // Each read has a 3000 ms wall-clock budget. The time tells a budget expiry apart from a refusal.
            assert.equal(status, 'ready', `Warm selection ${i + 1} of 20 took ${Math.round(elapsed)} ms`);
            warm.push(elapsed);
          }
          // A saved choice the grant does not cover is ignored, never read.
          const other = await selectOfflineConversation(reader, { preferred: { repoId: 'fixture/other' }, signal: new AbortController().signal });
          assert.ok(other.status === 'ready');
          assert.equal(other.selection.repoId, repoId);
        }

        // Cancellation, a replaced sign-in, another device, expiry and a cleared credential are each final.
        for (const change of ['cancel', 'sign-in'] as const) {
          const reads = (await host.call<{ historyReads: number }>({ kind: 'state' })).historyReads;
          await host.call({ kind: 'change', change: 'hold-history' });
          const controller = new AbortController();
          const pending = select(controller.signal);
          try {
            await waitForHistory(host, reads);
            if (change === 'cancel') controller.abort();
            else desktopSignIn = 'a-replacement-sign-in';
          } finally { await host.call({ kind: 'change', change: 'release' }); }
          assert.deepEqual(await pending, { status: 'denied' });
          desktopSignIn = signIn;
        }
        view.device = { id: devices.macbook, name: 'Other', kind: 'desktop' };
        assert.deepEqual(await select(), { status: 'denied' });
        view.device = { id: devices.host, name: 'Fixture', kind: 'desktop' };
        now = (await openFile().load())!.credential.expiresAt;
        assert.deepEqual(await select(), { status: 'denied' });
        now = 0;
        assert.equal((await select()).status, 'ready');
      }

      const after = await host.call<Record<string, unknown>>({ kind: 'state' });
      // Discovery and history wrote nothing: no opened checkout, revision change, command or SQLite commit.
      for (const key of ['opened', 'revision', 'commandIds', 'turn', 'dataVersion']) assert.deepEqual(after[key], before[key]);
      assert.deepEqual(after.networkAttempts, []);
      assert.equal(relayReads, 0);
    } finally {
      await host.close();
      stopAllowing?.();
    }
  }
  assert.deepEqual(new Map(attempted as Map<string, number>), hostedBefore, 'Discovery and history made no hosted request');
  await openFile().clear();
  t.diagnostic(JSON.stringify({ coldMs: coldMs.map(ms => Math.round(ms)), warmSelections: warm.length,
    p50Ms: Number(percentile(warm, 0.5).toFixed(2)), p95Ms: Number(percentile(warm, 0.95).toFixed(2)) }));
});

test('the gated DesktopConnection selects its granted conversation with no saved workspace, and sign-out ends the selection',
  { skip: process.platform !== 'darwin' }, async t => {
    const grantRoot = await mkdtemp('/private/tmp/lucidity-host-read.');
    t.after(() => rm(grantRoot, { recursive: true, force: true }));
    const directory = join(grantRoot, 'offline-reads');
    const home = process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT!;
    const root = await mkdtemp(join(home, 'discovery-'));
    await writeFile(join(root, 'seed.json'), JSON.stringify({ generation: 1, revision: '1', grants: {} }), { mode: 0o600 });
    const host = daemon(root);
    let stopAllowing: (() => void) | undefined;
    t.after(async () => { try { await host.close(); } finally { stopAllowing?.(); } });
    const response = await host.call<{ socketPath: string; runtime: ComputerRuntime }>({ kind: 'host-read-start', grantRoot });
    stopAllowing = allowLocalSocket(response.socketPath);

    // A profile that signed in and paired earlier, enrolled with its saved sign-in. Nothing about a workspace is saved.
    const key = 'luc_pc_' + 'b'.repeat(64);
    const profile = await mkdtemp(join(home, 'desktop-'));
    await writeFile(join(profile, 'desktop-device-id'), devices.host, { mode: 0o600 });
    await writeFile(join(profile, 'device-profile.json'), JSON.stringify({ name: 'Synthetic desktop', kind: 'desktop' }));
    await writeFile(join(profile, 'desktop-account.enc'), await encryption.encrypt(JSON.stringify({
      apiUrl: HOSTED_API_URL, id: randomUUID(), code: 'A'.repeat(24), expiresAt: new Date(0).toISOString(),
      secret: 'a'.repeat(64), key, account,
    })), { mode: 0o600 });
    const view: ConnectionView = { auth: 'signed-in', account, connected: true, workReady: true, localComputerId: computerId,
      device: { id: devices.host, name: 'Synthetic desktop', kind: 'desktop' },
      presence: { type: 'presence', daemonConnected: true, readOnly: true,
        computer: { id: computerId, name: 'Fixture', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
        runtime: { ...response.runtime, appVersion: '0.18.0', managedUpdates: 1 } } };
    const link = { id: computerId, proof: 'cd'.repeat(32) };
    let polls = 0;
    const enrollment = new DesktopHostReadEnrollment({
      store: new HostReadCredentialFile(profile, encryption), release, directory, apiUrl: HOSTED_API_URL,
      current: () => ({ view, credential: key }), localLink: async () => link, now: () => 0,
      wait: async () => { if (!polls++) assert.equal(await host.call({ kind: 'host-read-poll' }), 'ready'); },
      fetch: async (_url, options) => {
        const headers = { ...options?.headers as Record<string, string>, Authorization: 'fixture-desktop' };
        return new Response(null, { status: await host.call<number>({ kind: 'host-read-offer', headers, body: String(options?.body) }) });
      },
    });
    try { await enrollment.update({ credential: key, deviceId: devices.host, link, installationProof: 'bc'.repeat(32) }); }
    finally { enrollment.close(); }

    // The fixture daemon's grant clock starts at 0. Desktop checks expiry against Date.now().
    t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
    const desktop = new DesktopConnection({
      directory: profile, apiUrl: HOSTED_API_URL, webUrl: 'https://lucidity.build', name: 'Synthetic desktop', release,
      hostReadDirectory: directory, encryption, openBrowser: async () => assert.fail('Opening a browser would need the hosted service'),
      emit: () => {},
    });
    t.after(() => desktop.close());
    let relayReads = 0;
    const routes = desktop.codeReadRoutes, read = routes.read.bind(routes);
    t.mock.method(routes, 'read', (input: Parameters<typeof read>[0], relay: Parameters<typeof read>[1], abort?: AbortSignal) =>
      read(input, { pair: () => relay.pair(), read: request => { relayReads++; return relay.read(request); } }, abort));
    await desktop.start();
    const started = performance.now();
    const result = await desktop.selectOfflineConversation();
    const selectedMs = performance.now() - started;
    assert.equal(result.status, 'ready');
    assert.ok(result.status === 'ready');
    assert.deepEqual(result.selection, { repoId, label: 'Main', revision: '1' });
    assert.equal(result.history.checkout?.revision, '1');
    assert.ok(result.history.runs?.some(run => run.frames.some(frame => frame.text === 'Saved reply 1')));

    // Sign-out while the history read is held ends the whole selection, even though the read itself was admitted.
    const reads = (await host.call<{ historyReads: number }>({ kind: 'state' })).historyReads;
    await host.call({ kind: 'change', change: 'hold-history' });
    const pending = desktop.selectOfflineConversation();
    try {
      await waitForHistory(host, reads);
      // Its hosted revocation is refused by the network guard; the local grant is cleared first.
      await assert.rejects(desktop.signOut());
    } finally { await host.call({ kind: 'change', change: 'release' }); }
    assert.deepEqual(await pending, { status: 'denied' });
    assert.notEqual((await desktop.selectOfflineConversation()).status, 'ready');
    assert.equal(relayReads, 0);
    t.diagnostic(JSON.stringify({ desktopSelectionMs: Number(selectedMs.toFixed(2)) }));
  });
