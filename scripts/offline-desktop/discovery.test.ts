import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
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
        // The grant still names revision 1, so the cleared conversation is not listed or readable.
        assert.deepEqual(await select(), { status: 'empty', computerId });
        for (const revision of ['1', '2'])
          assert.equal((await reader.read(history(revision), new AbortController().signal)).status, 'denied');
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
            assert.equal((await select()).status, 'ready');
            warm.push(performance.now() - time);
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
