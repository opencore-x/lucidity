import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { pairedLanClientEnrollment, type LanClientSelection } from './pairedLanClientEnrollment.js';
import { pairedLanClientStore } from './pairedLanClientStore.js';
import { LanOffer, PAIRED_LAN_ENROLLMENT_WINDOW_MS, type LanChallenge, type LanEnrollment } from './pairedLanEnrollment.js';

const confirmedRevocation = (pair: LanEnrollment['pair']) =>
  Response.json({ code: 'PAIRED_LAN_REVOKED', deviceRecord: pair.deviceRecord, generation: pair.generation }, { status: 403 });

for (const [name, denial, permanent, replacePair] of [
  ['generic 401', () => Response.json({ code: 'UNAUTHORIZED' }, { status: 401 }), false],
  ['generic 403', () => new Response(null, { status: 403 }), false],
  ['unbound device removal', () => Response.json({ code: 'DEVICE_REVOKED' }, { status: 401 }), false],
  ['bound revocation', confirmedRevocation, true],
  ['bound revocation of the prior pairing', confirmedRevocation, true, true],
] as const) {
  test(name + ' withdraws the old key durably and only confirmed revocation blocks fresh enrollment', async () => {
    let now = Date.now();
    const scope = { accountId: 'account', deviceId: 'client', computerId: 'host', protocol: 1 };
    const pair = { peer: scope, deviceRecord: randomUUID(), generation: 'a'.repeat(64), clientRelease: 'client-1', daemonRelease: 'host-1' };
    let enrollmentPair = pair;
    const read = { settings: true } as const;
    let selection: LanClientSelection = {
      revision: 'first', scope, generation: pair.generation, release: pair.clientRelease, daemonRelease: pair.daemonRelease,
      read, identity: { credential: 'synthetic-first', installationProof: 'b'.repeat(64) },
    };
    const oldHandle = 'old-key';
    const identities = new Set([oldHandle]);
    const certificate = 'Y2VydA==';
    const issued = (id: string): LanEnrollment => ({
      pair: enrollmentPair, endpoint: { hostname: 'fixture.local', port: 8000 },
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
    let sawDenial!: () => void, releaseBody!: () => void;
    const denialReceived = new Promise<void>(resolve => { sawDenial = resolve; });
    const bodyReleased = new Promise<void>(resolve => { releaseBody = resolve; });
    let challenge: LanChallenge;
    const fetcher: typeof fetch = async (url, request) => {
      const path = new URL(String(url)).pathname.replace('/api/paired-lan-enrollment', '');
      calls.push(path);
      if (path === '/self') {
        const rejected = denial(pair);
        const body = await rejected.text();
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            await bodyReleased;
            if (body) controller.enqueue(new TextEncoder().encode(body));
            controller.close();
          },
        });
        sawDenial();
        return new Response(stream, { status: rejected.status, headers: rejected.headers });
      }
      assert.equal((request?.headers as Record<string, string>).Authorization, 'Bearer synthetic-recovered');
      if (path === '') {
        challenge = { id: randomUUID(), pair: enrollmentPair, issuedAt: now, deadline: now + PAIRED_LAN_ENROLLMENT_WINDOW_MS,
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
    const checking = original.refresh();
    try {
      await denialReceived;
      await turn();
      assert.equal(await original.active(), undefined, 'the denied key is unavailable while the body is stalled');
      assert.equal(identities.has(oldHandle), false);
      assert.equal(JSON.parse(saved!).revoked.length, 0);
      now++;
      selection = { ...selection, revision: 'recovered',
        identity: { credential: 'synthetic-recovered', installationProof: 'c'.repeat(64) } };
      assert.equal(await client().active(), undefined, 'sign-in recovery cannot load the denied key');
      if (replacePair) {
        enrollmentPair = { ...pair, generation: 'd'.repeat(64) };
        selection = { ...selection, generation: enrollmentPair.generation };
        await client().refresh();
        assert.equal((await client().active())?.handle, 'fresh-key');
      }
    } finally {
      releaseBody();
      await checking;
    }
    assert.deepEqual(JSON.parse(saved!).revoked, permanent ? [pair.generation + ':' + pair.deviceRecord] : []);
    if (!replacePair) {
      assert.deepEqual(calls, ['/self']);
      await client().refresh();
    }
    assert.equal(calls.length, 4);
    const recovered = !permanent || replacePair === true;
    assert.equal((await client().active())?.handle, recovered ? 'fresh-key' : undefined);
    assert.equal(identities.has('fresh-key'), recovered);
  });
}

/** The control plane stamps the challenge, and this device's clock is `behindMs` behind it. */
async function enrollWithClockBehind(behindMs: number) {
  const now = Date.now();
  const scope = { accountId: 'account', deviceId: 'client', computerId: 'host', protocol: 1 };
  const pair = { peer: scope, deviceRecord: randomUUID(), generation: 'a'.repeat(64), clientRelease: 'client-1', daemonRelease: 'host-1' };
  const read = { settings: true } as const;
  const selection: LanClientSelection = { revision: 'first', scope, generation: pair.generation, release: pair.clientRelease,
    daemonRelease: pair.daemonRelease, read, identity: { credential: 'synthetic', installationProof: 'b'.repeat(64) } };
  let saved: string | null = null;
  let challenge: LanChallenge;
  const client = pairedLanClientEnrollment({
    enabled: true, apiUrl: 'https://api.lucidity.build', now: () => now,
    signal: new AbortController().signal, current: () => selection,
    protectedClient: pairedLanClientStore({
      current: () => selection, now: () => now,
      storage: { read: async () => saved, write: async value => { saved = value; } },
      native: {
        prepare: async () => ({ handle: 'key', publicKey: 'dGVzdA==' }),
        sign: async () => 'c2ln',
        discard: async () => {},
        installIdentity: async () => true,
        matchesIdentity: async () => true,
      },
    }),
    fetch: async (url, request) => {
      const path = new URL(String(url)).pathname.replace('/api/paired-lan-enrollment', '');
      if (path === '') {
        const issuedAt = now + behindMs;
        challenge = { id: randomUUID(), pair, issuedAt, deadline: issuedAt + PAIRED_LAN_ENROLLMENT_WINDOW_MS,
          offer: LanOffer.parse(JSON.parse(String(request?.body))) };
        return Response.json(challenge, { status: 201 });
      }
      if (path.endsWith('/proof')) return new Response(null, { status: 204 });
      return Response.json({ pair, endpoint: { hostname: 'fixture.local', port: 8000 }, client: 'Y2VydA==',
        server: 'Y2VydA==', anchor: 'Y2VydA==',
        lease: { id: challenge.id, issuedAt: challenge.issuedAt, expiresAt: challenge.issuedAt + 120_000, read } });
    },
  });
  await client.refresh();
  return client.active();
}

test('enrolls when this device clock is slightly behind, and not beyond the tolerance', async () => {
  assert.ok(await enrollWithClockBehind(5_000));
  assert.equal(await enrollWithClockBehind(10 * 60_000), undefined);
});

for (const compatibility of ['off', 'current', 'old API', 'old agent'] as const) {
  test(`write enrollment with ${compatibility}`, async () => {
    const now = Date.now();
    const signal = new AbortController().signal;
    const scope = { accountId: 'account', deviceId: 'client', computerId: 'host', protocol: 1 };
    const pair = { peer: scope, deviceRecord: randomUUID(), generation: 'a'.repeat(64), clientRelease: 'client-1', daemonRelease: 'host-1' };
    const read = { settings: true } as const;
    const write = { worktrees: [{ repoId: 'repo', workerId: '01900000-0000-7000-8000-000000000001' }] };
    const selection: LanClientSelection = { revision: 'one', scope, generation: pair.generation, release: pair.clientRelease,
      daemonRelease: pair.daemonRelease, identity: { credential: 'synthetic', installationProof: 'b'.repeat(64) }, read,
      ...(compatibility === 'off' ? {} : { write }) };
    const offers: LanOffer[] = [];
    let saved: string | null = null;
    let challenge: LanChallenge;
    const client = pairedLanClientEnrollment({
      enabled: true, signal, now: () => now, current: () => selection, apiUrl: 'https://api.lucidity.build',
      protectedClient: pairedLanClientStore({
        current: () => selection, now: () => now,
        storage: { read: async () => saved, write: async value => { saved = value; } },
        native: { prepare: async () => ({ handle: 'key', publicKey: 'dGVzdA==' }), sign: async () => 'c2ln',
          installIdentity: async () => true, matchesIdentity: async () => true, discard: async () => {} },
      }),
      fetch: async (url, request) => {
        const path = new URL(String(url)).pathname.replace('/api/paired-lan-enrollment', '');
        if (path === '/self' || path.endsWith('/proof')) return new Response(null, { status: 204 });
        if (path === '') {
          const offer = LanOffer.parse(JSON.parse(String(request?.body)));
          offers.push(offer);
          if (compatibility === 'old API' && offer.write) return new Response(null, { status: 400 });
          const { write: asked, ...readOnly } = offer;
          challenge = { id: randomUUID(), pair, issuedAt: now, deadline: now + PAIRED_LAN_ENROLLMENT_WINDOW_MS,
            ...(compatibility === 'current' && asked ? { offer, controllerDeviceId: randomUUID() } : { offer: readOnly }) };
          return Response.json(challenge, { status: 201 });
        }
        return Response.json({ pair, endpoint: { hostname: 'fixture.local', port: 8000 }, client: 'Y2VydA==',
          server: 'Y2VydA==', anchor: 'Y2VydA==', lease: { id: challenge.id, issuedAt: now, expiresAt: now + 120_000, read,
            ...(challenge.offer.write ? { write: challenge.offer.write } : {}) } });
      },
    });
    await client.refresh();
    const active = await client.active();
    assert.ok(active);
    assert.deepEqual(active.enrollment.lease.write, compatibility === 'current' ? write : undefined);
    assert.deepEqual(offers.map(offer => !!offer.write), compatibility === 'old API' ? [true, false] : [compatibility !== 'off']);
  });
}
