import assert from 'node:assert/strict';
import test from 'node:test';
import { pairedLanClientEnrollment } from '@lucidity/shared/paired-lan-client-enrollment';
import { pairedLanClientStore } from '@lucidity/shared/paired-lan-client-store';
import type { LanChallenge, LanEnrollment, LanOffer } from '@lucidity/shared/paired-lan-enrollment';
import { pairedLanEnrollmentOwner, pairedLanInput, type PairedLanKeys } from './pairedLanEnrollmentOwner';
import { appliedLanGrant, type LanGrant } from './pairedLanGrant';
import { offlineLanSelection, stampLanEnrollment } from './pairedLanOfflineEnrollment';

const computer = '01900000-0000-7000-8000-000000000001';
const ready = {
  state: 'ready' as const, daemonRelease: '1.0.0', release: '2.0.0',
  scope: { accountId: 'account', deviceId: 'phone', computerId: computer, protocol: 1 },
};
const conversation = { repoId: 'repo', revision: '0', workerId: '01900000-0000-7000-8000-000000000002' };

function setup(enabled = true, support: 'wide' | 'old computer' | 'old API' = 'old computer') {
  let time = 1_000_000;
  let saved: string | null = null;
  let keys = 0;
  let revision = 0;
  let challenge: LanChallenge | undefined;
  let fail: 'network' | 'timeout' | 502 | undefined;
  let refused = false;
  const calls: string[] = [];
  const held = new Set<string>();
  const reads: LanOffer['read'][] = [];
  const offers: LanOffer[] = [];
  let applied: string | undefined;
  let withdrawing = () => {};
  const move = (next: number) => next > revision && !!(revision = next);
  const native: PairedLanKeys = {
    async prepareIdentity() {
      const handle = 'key-' + ++keys;
      held.add(handle);
      return { handle, publicKey: 'cHVibGlj' };
    },
    async signIdentity() { return 'c2lnbmF0dXJl'; },
    async installIdentity(handle) { return held.has(handle); },
    async matchesIdentity(handle) { return held.has(handle); },
    async discardIdentity(handle) {
      held.delete(handle);
      if (applied === handle) applied = undefined;
    },
    async applyEnrollment(next, handle) {
      if (!move(next)) return false;
      applied = handle;
      return true;
    },
    withdrawEnrollment(next) {
      if (!move(next)) return false;
      applied = undefined;
      withdrawing();
      return true;
    },
  };
  const pair = { peer: ready.scope, deviceRecord: '01900000-0000-4000-8000-000000000003', generation: 'a'.repeat(64),
    clientRelease: '2.0.0', daemonRelease: '1.0.0' };
  const fetcher = async (input: unknown, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace('/api/paired-lan-enrollment', '') || '/';
    calls.push(init!.method + ' ' + path);
    if (fail === 'network') throw new TypeError('Network request failed');
    if (fail === 'timeout') throw new DOMException('The operation timed out.', 'TimeoutError');
    if (fail) return new Response(null, { status: fail });
    if (path === '/client') return Response.json(pair);
    if (path === '/self') {
      return refused
        ? Response.json({ code: 'PAIRED_LAN_REVOKED', deviceRecord: pair.deviceRecord, generation: pair.generation }, { status: 403 })
        : new Response(null, { status: 204 });
    }
    if (path === '/') {
      const offered = JSON.parse(String(init!.body)) as LanOffer;
      offers.push(offered);
      if (support === 'old API' && offered.conversations) return new Response(null, { status: 400 });
      const { conversations, ...narrow } = offered;
      const offer = support === 'wide' && conversations ? offered : narrow;
      reads.push(offer.read);
      challenge = { id: '01900000-0000-4000-8000-' + String(reads.length).padStart(12, '0'), pair, offer,
        issuedAt: time, deadline: time + 90_000, ...(offer.write ? { controllerDeviceId: pair.deviceRecord } : {}) };
      return Response.json(challenge, { status: 201 });
    }
    if (path.endsWith('/proof')) return new Response(null, { status: 204 });
    const certificate = 'Y2VydA==';
    return Response.json({ pair, endpoint: { hostname: 'lucidity-fixture.local', port: 4000 }, server: certificate,
      anchor: certificate, client: certificate, lease: { id: challenge!.id, issuedAt: challenge!.issuedAt,
        expiresAt: challenge!.issuedAt + 300_000,
        read: challenge!.offer.conversations ? { conversations: true, settings: challenge!.offer.read.settings } : challenge!.offer.read,
        write: challenge!.offer.write } } satisfies LanEnrollment);
  };
  let loaded = 0;
  const boot = { boot: 'first-boot', elapsed: 10_000 };
  const makeOwner = (offline = false) => pairedLanEnrollmentOwner({
    enabled, accountId: offline ? ready.scope.accountId : undefined,
    apiUrl: 'https://api.lucidity.build', fetch: fetcher as typeof fetch, now: () => time,
    keys: () => { loaded++; return native; },
    provision: input => {
      loaded++;
      const store = pairedLanClientStore({
        current: input.current, native: input.native, now: input.now,
        storage: {
          read: async () => {
            if (!saved || !offline) return saved;
            const { mobileClock: _clock, ...record } = JSON.parse(saved);
            return JSON.stringify(record);
          },
          write: async value => { saved = value; },
        },
      });
      let renewal = false;
      const enrollment = pairedLanClientEnrollment({ ...input, protectedClient: {
        ...store, load: revision => renewal ? Promise.resolve(undefined) : store.load(revision),
      } });
      return {
        ...enrollment,
        async renew() {
          renewal = true;
          try { await enrollment.refresh(); } finally { renewal = false; }
        },
        ...(offline ? {
          restore: async () => offlineLanSelection(saved, () => boot, () => time),
          retireStored: async (_account: string, handle?: string) => {
            const active = handle ?? (saved && JSON.parse(saved).active?.handle);
            if (active) await store.withdraw('retired', active);
          },
        } : {}),
      };
    },
    identity: async () => { loaded++; return { credential: 'token', installationProof: 'b'.repeat(64) }; },
  });
  const owner = makeOwner();
  return {
    owner, calls, held, reads, offers,
    reopen() {
      const record = JSON.parse(saved!);
      saved = JSON.stringify({ ...record, mobileClock: stampLanEnrollment(record.active.enrollment.lease.id, boot, time) });
      applied = undefined;
      revision = 0;
      appliedLanGrant.withdraw();
      return makeOwner(true);
    },
    get applied() { return applied; },
    onWithdraw: (listen: () => void) => { withdrawing = listen; },
    get loaded() { return loaded; },
    get saved() { return saved; },
    advance: (ms: number) => { time += ms; },
    drop: (value: typeof fail) => { fail = value; },
    refuse: () => { refused = true; },
  };
}

const offline = { state: 'waiting' as const, accountId: ready.scope.accountId, computerId: computer,
  installation: { deviceId: ready.scope.deviceId, release: ready.release } };

const anotherChat = { ...conversation, workerId: '01900000-0000-7000-8000-000000000004' };

for (const support of ['old computer', 'old API'] as const) {
  test(`${support} can still enroll only the chat on screen`, async () => {
    const lan = setup(true, support);
    await lan.owner.update({ ...ready, conversation });
    assert.deepEqual(lan.offers.map(offer => offer.conversations), support === 'old API' ? [true, undefined] : [true]);
    assert.deepEqual(appliedLanGrant.get()?.read, { settings: true, history: conversation });
    lan.advance(1000);
    await lan.owner.update({ ...ready, conversation: anotherChat });
    assert.deepEqual(appliedLanGrant.get()?.read, { settings: true, history: anotherChat });
  });
}

test('switching chats with a wide lease keeps the same enrollment offline and on reconnect', async () => {
  const lan = setup(true, 'wide');
  await lan.owner.update({ ...ready, conversation });
  const grant = appliedLanGrant.get();
  assert.deepEqual(grant?.read, { conversations: true, settings: true });
  const calls = lan.calls.length;
  await lan.owner.update({ ...offline, conversation: anotherChat });
  await lan.owner.tick();
  assert.equal(lan.calls.length, calls);
  await lan.owner.update({ ...ready, conversation: anotherChat });
  await lan.owner.tick();
  assert.equal(lan.offers.length, 1);
  assert.equal(appliedLanGrant.get()?.id, grant?.id);
  lan.advance(250_000);
  await lan.owner.tick();
  assert.equal(lan.offers.length, 2);
  assert.deepEqual(lan.offers[1]?.read.history, anotherChat);
});

test('changing the Worktree list or retaking control renews writes while keeping the wide read', async () => {
  const lan = setup(true, 'wide');
  const input = (view: typeof conversation, writeTenure: number) => ({ ...ready, conversation: view, writeTenure,
    write: { worktrees: [{ repoId: view.repoId, workerId: view.workerId }] } });
  for (const next of [input(conversation, 1), input(anotherChat, 1), input(anotherChat, 2)]) {
    lan.advance(1000);
    await lan.owner.update(next);
    assert.deepEqual(appliedLanGrant.get()?.read, { conversations: true, settings: true });
    assert.deepEqual(appliedLanGrant.get()?.write, next.write);
    assert.equal(appliedLanGrant.get()?.writeTenure, next.writeTenure);
    assert.deepEqual(lan.offers.at(-1)?.read.history, next.conversation);
  }
  assert.equal(lan.offers.length, 3);
  assert.ok(lan.offers.every(offer => offer.conversations));
});

test('reopens offline under the saved lease, then checks the pairing and revocation online', async () => {
  const lan = setup();
  await lan.owner.update(ready);
  const expiry = appliedLanGrant.get()!.expiresAt;
  const reopened = lan.reopen();
  lan.calls.length = 0;
  await reopened.update(offline);
  assert.equal(lan.applied, 'key-1');
  assert.equal(appliedLanGrant.get()?.expiresAt, expiry);
  assert.deepEqual(lan.calls, []);
  lan.refuse();
  await reopened.update(ready);
  assert.equal(lan.applied, undefined);
  assert.deepEqual(lan.calls, ['POST /self']);
  assert.equal(appliedLanGrant.get(), undefined);
  assert.equal(JSON.parse(lan.saved!).active, undefined);
});

test('checks the control plane before renewing even without Mac relay presence', async () => {
  const lan = setup();
  await lan.owner.update(ready);
  const expiry = appliedLanGrant.get()!.expiresAt;
  const reopened = lan.reopen();
  await reopened.update(offline);
  lan.advance(1000);
  lan.calls.length = 0;
  await reopened.update({ ...offline, online: true });
  assert.deepEqual(lan.calls.slice(0, 3), ['POST /self', 'GET /client', 'POST /']);
  assert.equal(lan.applied, 'key-2');
  assert.ok(appliedLanGrant.get()!.expiresAt > expiry);
});

for (const changed of ['account', 'computer', 'device'] as const) {
  test(`an offline relaunch with a different ${changed} removes the old credential`, async () => {
    const lan = setup();
    await lan.owner.update(ready);
    const reopened = lan.reopen();
    await reopened.update({ ...offline,
      ...(changed === 'account' ? { accountId: 'other' } : changed === 'computer' ? { computerId: 'other' }
        : { installation: { ...offline.installation, deviceId: 'other' } }) });
    assert.equal(lan.applied, undefined);
    assert.equal(lan.held.size, 0);
    assert.equal(JSON.parse(lan.saved!).active, undefined);
  });
}

test('a Mac refusal deletes the restored credential', async () => {
  const lan = setup();
  await lan.owner.update(ready);
  const reopened = lan.reopen();
  await reopened.update(offline);
  appliedLanGrant.get()?.refused?.();
  assert.equal(lan.applied, undefined);
  // Retirement is serialized by the protected store.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.parse(lan.saved!).active, undefined);
});

test('sign-out during a cold restore clears the saved credential before it can be used', async () => {
  const lan = setup();
  await lan.owner.update(ready);
  const reopened = lan.reopen();
  const restoring = reopened.update(offline);
  reopened.dispose();
  await restoring;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lan.applied, undefined);
  assert.equal(appliedLanGrant.get(), undefined);
  assert.equal(JSON.parse(lan.saved!).active, undefined);
});

test('does nothing at all while switched off', async () => {
  const lan = setup(false);
  await lan.owner.update({ ...ready, conversation });
  await lan.owner.tick();
  lan.owner.dispose();
  assert.deepEqual([lan.loaded, lan.calls.length, lan.held.size, lan.saved], [0, 0, 0, null]);
});

test('enrolls for Settings and the viewed conversation, then renews inside the lease', async () => {
  const lan = setup();
  await lan.owner.update({ ...ready, conversation });
  assert.equal(lan.applied, 'key-1');
  assert.deepEqual(lan.reads[0], { settings: true, history: conversation });
  lan.advance(200_000);
  await lan.owner.tick();
  assert.equal(lan.applied, 'key-1');
  lan.advance(50_000);
  await lan.owner.tick();
  assert.equal(lan.applied, 'key-2');
  assert.deepEqual([...lan.held], ['key-2']);
});

test('enrolls again for another conversation', async () => {
  const lan = setup();
  await lan.owner.update({ ...ready, conversation });
  lan.advance(1_000);
  const next = { repoId: 'other', revision: 'r1' };
  await lan.owner.update({ ...ready, conversation: next });
  assert.equal(lan.applied, 'key-2');
  assert.deepEqual(lan.reads[1], { settings: true, history: next });
});

test('tells the reader what the applied lease covers, and forgets it on withdrawal', async () => {
  const lan = setup();
  await lan.owner.update({ ...ready, conversation });
  assert.deepEqual(appliedLanGrant.get(), { id: '01900000-0000-4000-8000-000000000001', scope: ready.scope,
    read: { settings: true, history: conversation }, expiresAt: 1_300_000 });
  // The same conversation at a newer revision. The lease held still names the old one.
  lan.drop('network');
  await lan.owner.update({ ...ready, conversation: { ...conversation, revision: '1' } });
  assert.deepEqual(appliedLanGrant.get()?.read, { settings: true });
  lan.drop(undefined);
  // A lease replaces another only when it was issued later.
  lan.advance(1_000);
  await lan.owner.tick();
  assert.equal(appliedLanGrant.get()?.read.history?.revision, '1');
  void lan.owner.update({ state: 'gone' });
  assert.equal(appliedLanGrant.get(), undefined);
});

test('many short drops neither withdraw the enrollment nor stop renewals', async () => {
  const lan = setup();
  await lan.owner.update(ready);
  const failures = ['network', 'timeout', 502] as const;
  for (let drop = 0; drop < 168; drop++) {
    await lan.owner.update({ state: 'waiting', accountId: 'account', computerId: computer });
    assert.ok(lan.applied, 'a closed room withdrew at drop ' + drop);
    await lan.owner.update(ready);
    lan.drop(failures[drop % failures.length]);
    lan.advance(15_000);
    await lan.owner.tick();
    assert.ok(lan.applied, 'a failed request withdrew at drop ' + drop);
    lan.drop(undefined);
    lan.advance(5_000);
    await lan.owner.tick();
  }
  // 168 drops over 56 minutes, with each lease renewed before it ran out.
  assert.ok(lan.reads.length >= 12);
  assert.equal(lan.applied, 'key-' + lan.reads.length);
  assert.equal(lan.held.size, 1);
});

for (const [name, change] of [
  ['sign-out', { state: 'gone' as const }],
  ['an account change while disconnected', { state: 'waiting' as const, accountId: 'other' }],
  ['a computer change while disconnected', { state: 'waiting' as const, accountId: 'account', computerId: 'other' }],
] as const) {
  test('withdraws on ' + name + ' before update returns', async () => {
    const lan = setup();
    await lan.owner.update(ready);
    void lan.owner.update(change);
    assert.equal(lan.applied, undefined);
    assert.equal(lan.held.size, 0);
  });
}

test('withdraws on a new daemon release and enrolls for it only if the API agrees', async () => {
  const lan = setup();
  await lan.owner.update(ready);
  const update = lan.owner.update({ ...ready, daemonRelease: '1.1.0' });
  assert.equal(lan.applied, undefined);
  await update;
});

test('a read ended by a renewal is given the new lease, and one ended by a withdrawal is given none', async () => {
  const lan = setup();
  await lan.owner.update({ ...ready, conversation });
  const replacement = (held: LanGrant) => appliedLanGrant.replacement(held, new AbortController().signal);
  const first = appliedLanGrant.get()!;
  // A read asks as soon as the native module reports the old key gone, before the new one applies.
  const asked: Promise<LanGrant | undefined>[] = [];
  lan.onWithdraw(() => { asked.push(replacement(first)); });
  lan.advance(250_000);
  await lan.owner.tick();
  assert.equal(lan.applied, 'key-2');
  const second = appliedLanGrant.get()!;
  assert.notEqual(second.id, first.id);
  assert.deepEqual(await Promise.all(asked), [second]);

  lan.onWithdraw(() => {});
  lan.refuse();
  lan.advance(15_000);
  await lan.owner.tick();
  assert.equal(appliedLanGrant.get(), undefined);
  assert.equal(await replacement(second), undefined);
  assert.equal(await replacement(first), undefined);
});

test('withdraws on revocation', async () => {
  const lan = setup();
  await lan.owner.update(ready);
  lan.refuse();
  lan.advance(15_000);
  await lan.owner.tick();
  assert.equal(lan.applied, undefined);
  assert.equal(lan.held.size, 0);
  assert.match(lan.saved!, /"revoked":\["a{64}:/);
});

test('a sign-out during enrollment leaves nothing applied', async () => {
  const lan = setup();
  const enrolling = lan.owner.update(ready);
  await lan.owner.update({ state: 'gone' });
  await enrolling;
  assert.equal(lan.applied, undefined);
});

test('maps app state so only real changes withdraw', () => {
  const presence = { type: 'presence' as const, daemonConnected: true, computer: { id: computer },
    runtime: { protocol: 1, appVersion: '1.0.0', managedUpdates: 1 as const } };
  const app = { accountId: 'account', deviceId: 'phone', online: true, foreground: true, release: '2.0.0',
    presence: presence as never };
  assert.equal(pairedLanInput(app).state, 'ready');
  assert.equal(pairedLanInput({ ...app, online: false }).state, 'waiting');
  assert.equal(pairedLanInput({ ...app, foreground: false }).state, 'waiting');
  assert.equal(pairedLanInput({ ...app, presence: { ...presence, daemonConnected: false, runtime: null } as never }).state, 'waiting');
  assert.equal(pairedLanInput({ ...app, accountId: null }).state, 'gone');
  assert.equal(pairedLanInput({ ...app, presence: { ...presence, computer: null } as never }).state, 'gone');
  assert.equal(pairedLanInput({ ...app, presence: { ...presence, runtime: { protocol: 1 } } as never }).state, 'gone');
});
