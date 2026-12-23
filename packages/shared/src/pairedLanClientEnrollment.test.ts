import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { pairedLanClientEnrollment, type LanClientSelection } from './pairedLanClientEnrollment.js';
import { pairedLanClientStore } from './pairedLanClientStore.js';
import { LanOffer, PAIRED_LAN_ENROLLMENT_WINDOW_MS, type LanChallenge, type LanEnrollment } from './pairedLanEnrollment.js';

for (const [name, denial, permanent] of [
  ['generic 401', () => Response.json({ code: 'UNAUTHORIZED' }, { status: 401 }), false],
  ['generic 403', () => new Response(null, { status: 403 }), false],
  ['unbound device removal', () => Response.json({ code: 'DEVICE_REVOKED' }, { status: 401 }), false],
  ['bound revocation', (pair: LanEnrollment['pair']) =>
    Response.json({ code: 'PAIRED_LAN_REVOKED', deviceRecord: pair.deviceRecord, generation: pair.generation }, { status: 403 }), true],
] as const) {
  test(name + ' withdraws the old key durably and only confirmed revocation blocks fresh enrollment', async () => {
    let now = Date.now();
    const scope = { accountId: 'account', deviceId: 'client', computerId: 'host', protocol: 1 };
    const pair = { peer: scope, deviceRecord: randomUUID(), generation: 'a'.repeat(64), clientRelease: 'client-1', daemonRelease: 'host-1' };
    const read = { settings: true } as const;
    let selection: LanClientSelection = {
      revision: 'first', scope, generation: pair.generation, release: pair.clientRelease, daemonRelease: pair.daemonRelease,
      read, identity: { credential: 'synthetic-first', installationProof: 'b'.repeat(64) },
    };
    const oldHandle = 'old-key';
    const identities = new Set([oldHandle]);
    const certificate = 'Y2VydA==';
    const issued = (id: string): LanEnrollment => ({
      pair, endpoint: { hostname: 'fixture.local', port: 8000 },
      client: certificate, server: certificate, anchor: certificate,
      lease: { id, issuedAt: now, expiresAt: now + 120_000, read },
    });
    let saved: string | null = JSON.stringify({
      version: 1, revoked: [], active: { handle: oldHandle, enrollment: issued(randomUUID()) },
    });
    const open = () => pairedLanClientStore({
      current: () => selection, now: () => now,
      storage: { read: async () => saved, write: async value => { saved = value; } },
      native: {
        async prepare() {
          identities.add('fresh-key');
          return { handle: 'fresh-key', publicKey: 'dGVzdA==' };
        },
        async sign(_revision, handle) {
          assert.equal(handle, 'fresh-key');
          return 'c2ln';
        },
        async discard(_revision, handle) { identities.delete(handle); },
        async installIdentity(_revision, handle) { return identities.has(handle); },
        async matchesIdentity(handle) { return identities.has(handle); },
      },
    });
    const calls: string[] = [];
    let challenge: LanChallenge;
    const fetcher: typeof fetch = async (url, request) => {
      const path = new URL(String(url)).pathname.replace('/api/paired-lan-enrollment', '');
      calls.push(path);
      if (path === '/self') return denial(pair);
      assert.equal((request?.headers as Record<string, string>).Authorization, 'Bearer synthetic-recovered');
      if (path === '') {
        challenge = { id: randomUUID(), pair, issuedAt: now, deadline: now + PAIRED_LAN_ENROLLMENT_WINDOW_MS,
          offer: LanOffer.parse(JSON.parse(String(request?.body))) };
        return Response.json(challenge, { status: 201 });
      }
      if (path === '/requests/' + challenge.id + '/proof') {
        assert.deepEqual(JSON.parse(String(request?.body)), { signature: 'c2ln' });
        return new Response(null, { status: 204 });
      }
      assert.equal(path, '/requests/' + challenge.id);
      return Response.json(issued(challenge.id));
    };
    const client = () => pairedLanClientEnrollment({
      enabled: true, apiUrl: 'https://api.lucidity.build', now: () => now,
      signal: new AbortController().signal, current: () => selection, fetch: fetcher, protectedClient: open(),
    });
    const original = client();
    assert.equal((await original.active())?.handle, oldHandle);
    await original.refresh();
    assert.deepEqual(calls, ['/self']);
    assert.equal(identities.has(oldHandle), false);
    assert.equal(await client().active(), undefined);
    assert.equal(JSON.parse(saved!).revoked.length, permanent ? 1 : 0);

    now++;
    selection = { ...selection, revision: 'recovered',
      identity: { credential: 'synthetic-recovered', installationProof: 'c'.repeat(64) } };
    const recovered = client();
    await recovered.refresh();
    assert.equal(calls.length, 4);
    assert.equal((await client().active())?.handle, permanent ? undefined : 'fresh-key');
    assert.equal(identities.has('fresh-key'), !permanent);
  });
}
