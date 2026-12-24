import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPairedLanEnrollmentControl } from '../../apps/api/src/routes/pairedLanEnrollmentControl.js';
import { grantsLanRead } from '../../packages/shared/dist/pairedLanEnrollment.js';
import { pairedLanClientEnrollment, type LanClientSelection } from '../../packages/shared/dist/pairedLanClientEnrollment.js';
import { pairedLanClientStore } from '../../packages/shared/dist/pairedLanClientStore.js';
import { pairedLanEnrollment } from '../../apps/daemon/src/pairedLan/enrollment.js';
import { PairedLanLeaseStore } from '../../apps/daemon/src/pairedLan/leaseStore.js';
import { authorizeLanRead } from '../../apps/daemon/src/pairedLan/policy.js';

const settings = { settings: true as const };
const main = { ...settings, history: { repoId: 'repo', revision: '1' } };
const worker = { ...settings, history: { repoId: 'repo', revision: '0', workerId: '01900000-0000-7000-8000-000000000001' } };

test('a host may narrow a lease to the Settings part and nothing else', () => {
  assert.ok(grantsLanRead(main, main) && grantsLanRead(main, settings));
  assert.ok(!grantsLanRead(main, { history: main.history }));
  assert.ok(!grantsLanRead(main, worker));
  assert.ok(!grantsLanRead(settings, main));
  assert.ok(!grantsLanRead({ history: main.history }, settings));
});

test('a refused Main conversation still gives Settings, and a failing control plane refuses nothing', {
  skip: process.platform !== 'darwin' && 'macOS protected path checks required',
}, async t => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'luci-lan-narrow-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let now = Date.now();
  const apiUrl = 'https://api.lucidity.build';
  const generation = 'a'.repeat(64), serverCertificate = 'Y2VydA==';
  const peer = { accountId: 'account', deviceId: 'phone', computerId: 'computer', protocol: 1 };
  const host = { accountId: 'account', computerId: 'computer', generation, protocol: 1, daemonRelease: '1.0.0' };
  const hostRecord = randomUUID(), deviceRecord = randomUUID();
  const app = createPairedLanEnrollmentControl({
    enabled: () => true, now: () => now,
    async authenticate(c, role) {
      if (c.req.header('authorization') !== 'Bearer ' + role) return;
      return role === 'host' ? { accountId: 'account', deviceRecord: hostRecord, generation, computerId: 'computer' }
        : { accountId: 'account', deviceRecord };
    },
    pairing: async () => ({ host: hostRecord, generation, computerId: 'computer', deviceId: 'phone', clientRelease: 'app' }),
    compatibility: () => ({ protocol: 1, daemonRelease: '1.0.0' }),
  });
  let failing = false;
  const deleted: string[] = [];
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (init?.method === 'DELETE') deleted.push(url.pathname);
    // The host's answer is what gets lost: its result never reaches the control plane.
    if (failing && url.pathname.endsWith('/result')) return new Response(null, { status: 503 });
    return app.request(url.pathname.replace('/api/paired-lan-enrollment', '') + url.search || '/', init);
  }) as typeof fetch;
  const { signal } = new AbortController();
  const store = await PairedLanLeaseStore.open(directory);
  const service = pairedLanEnrollment({ enabled: true, apiUrl, store, signal, fetch: fetcher, now: () => now,
    identity: () => ({ credential: 'host', installationProof: 'b'.repeat(64) }),
    current: () => ({ ...host, endpoint: { hostname: 'fixture.local', port: 43210 }, serverCertificate, revision: 'live' }),
    authorize: (pair, read) => authorizeLanRead(host, false, pair, read, now),
    issue: async () => ({ anchor: serverCertificate, server: serverCertificate, client: serverCertificate,
      fingerprint256: Array.from(randomBytes(32), byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(':'),
      validFrom: now - 1000, validTo: now + 3_600_000 }) });

  let selection: LanClientSelection = { revision: '1', scope: peer, generation, daemonRelease: '1.0.0', release: 'app',
    read: main, identity: { credential: 'client', installationProof: 'c'.repeat(64) } };
  const keys = new Map<string, KeyObject>();
  let saved: string | null = null;
  let waits = 0;
  const client = pairedLanClientEnrollment({ enabled: true, apiUrl, signal, fetch: fetcher, now: () => now,
    current: () => selection,
    protectedClient: pairedLanClientStore({ current: () => selection, now: () => now,
      storage: { read: async () => saved, write: async value => { saved = value; } },
      native: {
        async prepare() {
          const handle = randomUUID(), pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
          keys.set(handle, pair.privateKey);
          return { handle, publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
        },
        sign: async (_revision, handle, message) => sign('sha256', Buffer.from(message), keys.get(handle)!).toString('base64'),
        installIdentity: async () => true,
        matchesIdentity: async handle => keys.has(handle),
        discard: async (_revision, handle) => { keys.delete(handle); },
      } }),
    async wait() {
      // Give up like a timeout would after a few unanswered polls.
      if (++waits > 3) throw Error('No answer yet.');
      await service.refresh()?.catch(() => {});
    } });
  async function enroll(revision: string, read: LanClientSelection['read']) {
    now += 91_000;
    waits = 0;
    selection = { ...selection, revision, read };
    await client.refresh()?.catch(() => {});
    return (await client.active())?.enrollment.lease.read;
  }

  failing = true;
  assert.equal(await enroll('1', main), undefined);
  assert.deepEqual(deleted, [], 'a failing control plane is not a refusal');
  failing = false;
  assert.deepEqual(await enroll('1', main), settings);
  // Another conversation is asked for in full, even while the narrowed lease is still current.
  now -= 90_000;
  assert.deepEqual(await enroll('2', worker), worker);
  assert.deepEqual(await enroll('3', main), settings);
  assert.deepEqual(deleted, []);
});
