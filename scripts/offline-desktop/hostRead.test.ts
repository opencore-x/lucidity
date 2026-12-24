import assert from 'node:assert/strict';
import { chmod, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import type { HostReadRequest } from '../../apps/desktop/src/hostReadClient.js';
import { DesktopHostReadEnrollment } from '../../apps/desktop/src/hostReadEnrollment.js';
import { HostReadCredentialFile, hostReadPrincipal } from '../../apps/desktop/src/hostReadCredential.js';
import { SupervisedHostReads } from '../../apps/desktop/src/supervisedHostReads.js';
import { ComputerSettingsService, type ComputerSettingsState } from '../../apps/desktop/src/computerSettings.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import type { WorkbenchConnection } from '../../apps/desktop/src/workbench.js';
import { CodeReadRoutes } from '../../packages/shared/src/codeReadRoutes.js';
import { HOSTED_API_URL } from '../../packages/shared/src/constants.js';
import type { ComputerRuntime } from '../../packages/shared/src/index.js';
import { account, computerId, devices, repoId } from './fixture.js';
import { SAME_HOST_OFFLINE_READ_MS } from '../../packages/shared/src/hostReadControl.js';
import { allowLocalSocket, attempted } from './no-network.mjs';
import { daemon } from './transport.js';

const id = '01900000-0000-7000-8000-000000000099';
const signal = new AbortController().signal;
const history: HostReadRequest = { id, kind: 'workspaces', command: { action: 'history', checkout: true, repoId, revision: '1' } };
const configRequest: HostReadRequest = { id, kind: 'getConfig' };
const release = 'fixture-release';
const signIn = 'synthetic-desktop-sign-in';

// The fixture replaces Keychain with a sentinel and verifies use of the
// encryption interface. The Desktop generates the bearer before submitting a digest.
const encryption = {
  available: async () => true,
  encrypt: async (value: string) => Buffer.from(value, 'utf8').reverse(),
  decrypt: async (data: Buffer) => Buffer.from(data).reverse().toString('utf8'),
};

async function waitForRead(host: ReturnType<typeof daemon>, kind: 'historyReads' | 'settingsReads', before: number) {
  for (let i = 0; i < 100; i++) {
    if ((await host.call<Record<typeof kind, number>>({ kind: 'state' }))[kind] > before) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail(kind + ' did not reach the daemon');
}

test('same-host IPC reads current Settings and history after restart with a persisted grant', { skip: process.platform !== 'darwin' }, async t => {
  const grantRoot = await mkdtemp('/private/tmp/lucidity-host-read.');
  t.after(() => rm(grantRoot, { recursive: true, force: true }));
  const home = process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT!;
  const desktopRoot = await mkdtemp(join(home, 'desktop-grant-'));
  const openFile = () => new HostReadCredentialFile(desktopRoot, encryption);
  const cold: number[] = [];
  const pairs: number[] = [];
  // Read budgets keep their 3000 ms values but run on this clock. A loaded runner took 21 to 31 s
  // for this test, long enough for a held Settings or history reply to outlive a wall-clock budget
  // and come back denied. Expiry is checked explicitly below instead.
  const budgets: { due: number; controller: AbortController }[] = [];
  let budgetClock = 0;
  // The only mock of AbortSignal.timeout, restored by node:test when the test ends, even on failure.
  const budgetCalls = t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => {
    const controller = new AbortController();
    budgets.push({ due: budgetClock + milliseconds, controller });
    return controller.signal;
  });
  const advanceBudgets = (milliseconds: number) => {
    budgetClock += milliseconds;
    for (const budget of budgets.splice(0)) {
      if (budget.due > budgetClock) budgets.push(budget);
      else budget.controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    }
  };

  for (const generation of [1, 2, 3]) {
    const root = await mkdtemp(join(home, 'host-read-'));
    await writeFile(join(root, 'seed.json'), JSON.stringify({ generation, revision: '1', grants: {} }), { mode: 0o600 });
    const started = performance.now();
    const host = daemon(root);
    let stopAllowing: (() => void) | undefined;
    try {
      const response = await host.call<{ socketPath: string; runtime: ComputerRuntime }>({
        kind: 'host-read-start', grantRoot,
      });
      stopAllowing = allowLocalSocket(response.socketPath);
      if (generation === 1) {
        const store = openFile();
        const view: ConnectionView = { auth: 'signed-in', account, connected: true, workReady: true, localComputerId: computerId,
          device: { id: devices.host, name: 'Fixture', kind: 'desktop' },
          presence: { type: 'presence', daemonConnected: true, readOnly: true,
            computer: { id: computerId, name: 'Fixture', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
            runtime: { ...response.runtime, appVersion: '0.18.0', managedUpdates: 1 } } };
        const link = { id: computerId, proof: 'cd'.repeat(32) };
        const registration = { credential: signIn, deviceId: devices.host, link, installationProof: 'bc'.repeat(32) };
        const digests = new Set<string>();
        let saves = 0;
        const enrollmentBudgets = budgetCalls.mock.callCount();
        const makeEnrollment = (wait: (milliseconds: number, signal: AbortSignal) => Promise<void>) => new DesktopHostReadEnrollment({
          store: { load: () => store.load(), clear: () => store.clear(), save: (...args) => { saves++; return store.save(...args); } },
          release, directory: join(grantRoot, 'offline-reads'), apiUrl: HOSTED_API_URL,
          current: () => ({ view, credential: signIn }), localLink: async () => link, now: () => 0, wait,
          fetch: async (url, options) => {
            assert.equal(String(url), HOSTED_API_URL + '/api/host-read-control');
            assert.equal(options?.redirect, 'error');
            const body = String(options?.body);
            const offer = JSON.parse(body);
            assert.deepEqual(Object.keys(offer).sort(), ['release', 'tokenDigest']);
            assert.match(offer.tokenDigest, /^[a-f0-9]{64}$/);
            assert.ok(!digests.has(offer.tokenDigest));
            digests.add(offer.tokenDigest);
            const headers = { ...options?.headers as Record<string, string>, Authorization: 'fixture-desktop' };
            const status = await host.call<number>({ kind: 'host-read-offer', headers, body });
            assert.equal(status, 202);
            return new Response(null, { status });
          },
        });
        let deniedElapsed = 0;
        let revocations = 0;
        const denied = makeEnrollment(async ms => {
          deniedElapsed += ms;
          if (!revocations++) assert.equal(await host.call<boolean>({ kind: 'host-read-revoke' }), true);
        });
        await denied.update(registration);
        await denied.update({ ...registration });
        assert.ok(revocations > 0);
        // The refusal is final at the scheduled first verification, not before it.
        assert.equal(deniedElapsed, 20_000);
        assert.equal(digests.size, 1);
        assert.equal(saves, 0);
        assert.equal(await store.load(), undefined);
        denied.close();
        await host.call({ kind: 'change', change: 'reset' });

        let entered!: (signal: AbortSignal) => void;
        const waiting = new Promise<AbortSignal>(resolve => { entered = resolve; });
        const late = makeEnrollment((_ms, signal) => new Promise<void>(resolve => {
          signal.addEventListener('abort', () => resolve(), { once: true });
          entered(signal);
        }));
        const pending = late.update(registration);
        assert.ok(pending);
        const waitingSignal = await Promise.race([waiting, pending.then(() => assert.fail('Enrollment did not reach the wait'))]);
        assert.equal(await host.call({ kind: 'host-read-poll' }), 'ready');
        view.account = { ...account, id: '10000000-0000-4000-8000-000000000099' };
        view.connected = false;
        void late.update(registration);
        assert.equal(waitingSignal.aborted, true);
        await pending;
        assert.equal(saves, 0);
        assert.equal(await store.load(), undefined);
        late.close();
        view.account = account;
        view.connected = true;

        let elapsed = 0, polls = 0;
        // The offer just missed the previous poll. Model the next full
        // polling interval plus response budget before the daemon installs it.
        const desktop = makeEnrollment(async ms => {
          assert.equal(await store.load(), undefined, 'An empty 202 must not commit a credential');
          elapsed += ms;
          if (elapsed >= 18_000 && !polls) {
            polls++;
            assert.equal(await host.call({ kind: 'host-read-poll' }), 'ready');
          }
        });
        const enrolling = desktop.update(registration);
        assert.equal(desktop.update({ ...registration }), undefined);
        await enrolling;
        await desktop.update({ ...registration });
        assert.equal(saves, 1, 'The first verification must allow the next daemon poll to persist the grant');
        // Desktop verifies one install check after the daemon's poll instead of waiting the full 20 s.
        assert.equal(polls, 1);
        assert.equal(elapsed, 18_250);
        const saved = await store.load();
        assert.ok(saved);
        assert.equal(saved.credential.expiresAt, SAME_HOST_OFFLINE_READ_MS);
        assert.ok(digests.has(hostReadPrincipal(saved.credential.token)));
        assert.equal(digests.size, 3);
        assert.deepEqual(budgetCalls.mock.calls.slice(enrollmentBudgets).map(call => call.arguments[0]), [
          15_000, 30_000, 15_000, 30_000, 15_000, 30_000, 15_000,
        ]);
        desktop.close();
      }

      const enrollment = await openFile().load();
      assert.ok(enrollment);
      let desktopSignIn = signIn;
      let now = 0;
      let relayRequests = 0;
      let legacyClientReads = 0;
      let relayAvailable = false;
      const view: ConnectionView = { auth: 'signed-in', account, connected: false, presence: null,
        device: { id: devices.host, name: 'Fixture', kind: 'desktop' } };
      const routes = new CodeReadRoutes(() => now);
      const makeReader = (installedRelease = release) => new SupervisedHostReads({
        directory: join(grantRoot, 'offline-reads'), store: openFile(), routes, release: installedRelease,
        view: () => view, credential: () => desktopSignIn, now: () => now,
        route: (request, signal) => routes.read(request, { pair: () => relayAvailable ? enrollment.credential.peer : undefined, read: async () => {
          relayRequests++;
          return { state: 'unavailable' };
        } }, signal),
      });
      const client = makeReader();
      const settings = new ComputerSettingsService({
        view,
        get client() { legacyClientReads++; return undefined; },
      } as unknown as WorkbenchConnection, client);
      const readSettings = () => settings.call('computerSettings') as Promise<ComputerSettingsState>;

      if (generation === 3) {
        assert.equal((await client.read(configRequest, signal)).status, 'denied');
        await assert.rejects(readSettings(), /could not be verified/);
        assert.equal(relayRequests, 0);
        continue;
      }
      const before = await host.call<Record<string, unknown>>({ kind: 'state' });
      async function readPair() {
        const config = await readSettings();
        assert.equal(config.config.machineName, 'Daemon fixture ' + generation);
        assert.ok(config.config.hasOauthToken);
        assert.doesNotMatch(JSON.stringify(config), /synthetic-daemon-secret|synthetic-oauth-secret/);
        const result = await client.read(history, signal);
        assert.equal(result.status, 'ready');
        assert.equal(result.response.kind, 'workspaces');
        assert.equal(result.response.snapshot.checkout?.revision, '1');
        assert.ok(result.response.snapshot.runs?.some(run => run.frames.some(frame => frame.text === 'Saved reply ' + generation)));
      }
      await readPair();
      cold.push(performance.now() - started);
      if (generation === 1) {
        for (const cancel of [false, true]) {
          const before = await host.call<{ historyReads: number; settingsReads: number }>({ kind: 'state' });
          const controller = new AbortController();
          await host.call({ kind: 'change', change: cancel ? 'hold' : 'hold-history' });
          const pending = client.read(history, controller.signal);
          let settingsReply: ReturnType<typeof client.read> | undefined;
          try {
            await waitForRead(host, 'historyReads', before.historyReads);
            settingsReply = client.read(configRequest, signal);
            if (cancel) {
              await waitForRead(host, 'settingsReads', before.settingsReads);
              controller.abort();
              assert.equal((await pending).status, 'denied');
            } else {
              assert.equal((await settingsReply).status, 'ready');
            }
          } finally { await host.call({ kind: 'change', change: 'release' }); }
          assert.equal((await settingsReply)?.status, 'ready');
          assert.equal((await pending).status, cancel ? 'denied' : 'ready');
        }
        const locator = join(grantRoot, 'offline-reads', 'socket');
        for (const change of ['credential', 'endpoint']) {
          const before = await host.call<{ historyReads: number }>({ kind: 'state' });
          await host.call({ kind: 'change', change: 'hold-history' });
          const pending = client.read(history, signal);
          await waitForRead(host, 'historyReads', before.historyReads);
          if (change === 'credential') {
            await openFile().save({ ...enrollment, credential: { ...enrollment.credential, token: '0'.repeat(64) } });
          } else await rename(locator, locator + '.saved');
          try {
            await host.call({ kind: 'change', change: 'release' });
            assert.equal((await pending).status, 'denied', 'A held reply survived a changed ' + change);
          } finally {
            if (change === 'credential') await openFile().save(enrollment);
            else await rename(locator + '.saved', locator);
          }
        }

        // A reply that outlives its budget is a final denial. It never falls back to the
        // verified relay, and the next request gets a budget of its own.
        relayAvailable = true;
        const beforeBudget = await host.call<{ historyReads: number }>({ kind: 'state' });
        await host.call({ kind: 'change', change: 'hold-history' });
        const overdue = client.read(history, signal);
        let settled = false;
        void overdue.then(() => { settled = true; });
        try {
          await waitForRead(host, 'historyReads', beforeBudget.historyReads);
          advanceBudgets(2_999);
          await new Promise(resolve => setTimeout(resolve, 20));
          assert.equal(settled, false, 'A held reply inside its budget stays pending');
          advanceBudgets(1);
          assert.equal((await overdue).status, 'denied');
        } finally { await host.call({ kind: 'change', change: 'release' }); }
        assert.equal((await client.read(configRequest, signal)).status, 'ready');
        assert.equal(relayRequests, 0);
        relayAvailable = false;
      }
      if (generation === 2) {
        for (let i = 0; i < 20; i++) {
          const time = performance.now();
          await readPair();
          pairs.push(performance.now() - time);
        }
      }
      const after = await host.call<Record<string, unknown>>({ kind: 'state' });
      for (const key of ['opened', 'revision', 'commandIds', 'turn', 'dataVersion']) assert.deepEqual(after[key], before[key]);
      assert.deepEqual(after.networkAttempts, []);

      // A verified relay pairing is available for the denial cases. An
      // authorization failure must still keep the request off that route.
      relayAvailable = true;
      assert.equal((await client.read({ ...history, command: { ...history.command, revision: 'wrong' } }, signal)).status, 'denied');
      assert.equal((await makeReader('older-release').read(configRequest, signal)).status, 'denied');
      const credentialFile = join(desktopRoot, 'host-read.enc');
      await chmod(credentialFile, 0o644);
      assert.equal((await client.read(configRequest, signal)).status, 'denied');
      await chmod(credentialFile, 0o600);
      now = enrollment.credential.expiresAt;
      assert.equal((await client.read(configRequest, signal)).status, 'denied');
      now = 0;
      await openFile().save({ ...enrollment, credential: { ...enrollment.credential, token: '0'.repeat(64) } });
      await assert.rejects(readSettings(), /could not be verified/);
      await openFile().save(enrollment);
      await assert.rejects(settings.call('saveComputerSettings', {
        computerId: enrollment.credential.peer.computerId, patch: { reflect: true }, restart: true, expected: (await readSettings()).config,
      }), /offline/);

      await host.call({ kind: 'change', change: 'hold' });
      const cancellation = new AbortController();
      const pending = client.read(history, cancellation.signal);
      try {
        await waitForRead(host, 'historyReads', Number(after.historyReads));
        // Replace the main-process pairing epoch while the old reply is in flight.
        if (generation === 1) desktopSignIn = 'a-replacement-sign-in';
        else await host.call({ kind: 'host-read-revoke' });
      } finally { await host.call({ kind: 'change', change: 'release' }); }
      assert.equal((await pending).status, 'denied');
      if (generation === 1) {
        desktopSignIn = signIn;
        cancellation.abort();
        assert.equal((await client.read(configRequest, cancellation.signal)).status, 'denied');
      }
      assert.equal(relayRequests, 0);
      // The only read of connection.client was the rejected write.
      assert.equal(legacyClientReads, 1);
    } finally {
      await host.close();
      stopAllowing?.();
    }
  }
  await openFile().clear();
  assert.equal(await openFile().load(), undefined);
  assert.deepEqual([...attempted], []);
  pairs.sort((a, b) => a - b);
  t.diagnostic(JSON.stringify({ coldMs: cold.map(x => +x.toFixed(2)), warmPairs: pairs.length,
    p50Ms: +pairs[9]!.toFixed(2), p95Ms: +pairs[18]!.toFixed(2) }));
});
