import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { HostReadCredentialFile } from '../../apps/desktop/src/hostReadCredential.js';
import { DesktopHostReadEnrollment, HOST_READ_RENEW_MS } from '../../apps/desktop/src/hostReadEnrollment.js';
import { SupervisedHostReads } from '../../apps/desktop/src/supervisedHostReads.js';
import { CodeReadRoutes } from '../../packages/shared/src/codeReadRoutes.js';
import { HOSTED_API_URL } from '../../packages/shared/src/constants.js';
import { SAME_HOST_OFFLINE_READ_MS } from '../../packages/shared/src/hostReadControl.js';
import { devices } from './fixture.js';
import { encryption, history, key, link, readyView, release, signal, startDaemon } from './hostReadDesktop.js';

const renewalDue = (held: { expiresAt: number }) => held.expiresAt - SAME_HOST_OFFLINE_READ_MS + HOST_READ_RENEW_MS;

// Its own file, so its real reads at every install check get the full per-file limit apart from the startup test.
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
    assert.equal(first.after?.credential.expiresAt, SAME_HOST_OFFLINE_READ_MS);
    assert.equal(await read(), 'ready');
    for (const [poll, pollAfter] of [['late', 18_000], ['early', 250]] as const) {
      const held = (await store.load())!.credential;
      await setClock(renewalDue(held));
      assert.equal(await read(), 'ready');
      const renewed = await renew(pollAfter);
      assert.equal(renewed.polledAt, pollAfter);
      assert.notEqual(renewed.after?.credential.token, held.token);
      assert.equal(renewed.after?.credential.expiresAt, clock + SAME_HOST_OFFLINE_READ_MS);
      // Desktop verifies one 250 ms install check after the poll; the sample at each end of it is the only failure.
      assert.equal(renewed.elapsed, pollAfter + 250);
      assert.deepEqual(failedAt(renewed.reads), [pollAfter, pollAfter + 250]);
      assert.equal(await read(), 'ready');
      handovers[poll] = +renewed.realMs.toFixed(2);
    }

    // Sign-out after the daemon installed the new grant: nothing is saved and reads stop.
    let held = (await store.load())!.credential;
    await setClock(renewalDue(held));
    const signedOut = await renew(250, { afterPoll: enrolling => enrolling.invalidate() });
    assert.equal(signedOut.after, undefined);
    assert.ok(signedOut.reads.filter(read => read.at >= 250).every(read => read.status !== 'ready'));
    assert.notEqual(await read(), 'ready');

    // Revocation during a renewal: given up after the verification window, the held grant keeps its deadline and reads stop.
    await renew(18_000);
    held = (await store.load())!.credential;
    await setClock(renewalDue(held));
    assert.equal(await read(), 'ready');
    const refused = await renew(250, { revoke: true });
    assert.deepEqual(refused.after, refused.before);
    assert.equal(refused.elapsed, 24_000);
    assert.equal(failedAt(refused.reads)[0], 250);
    assert.equal(await read(), 'denied');
    assert.equal(relayReads, 0);
    t.diagnostic(JSON.stringify({ handoverMs: handovers }));
  });
