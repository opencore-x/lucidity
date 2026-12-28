import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pairedLanClientEnrollment, type LanClientSelection } from '../../packages/shared/dist/pairedLanClientEnrollment.js';
import { pairedLanClientStore } from '../../packages/shared/dist/pairedLanClientStore.js';
import { LanReadPermission, PAIRED_LAN_LEASE_MS } from '../../packages/shared/dist/pairedLanEnrollment.js';
import { PAIRED_LAN_READ_PATH } from '../../packages/shared/dist/pairedLanReads.js';
import { apiUrl, computer, computerId, accountId, macOnly, repoId, type Device, type Lease } from './pairedLanComputer.js';

type Computer = Awaited<ReturnType<typeof computer>>;
const wide = { conversations: true as const };
const granted = { settings: true, conversations: true };

const requestId = () => '01900000-0000-7000-b000-' + randomUUID().slice(-12);
const enroll = (f: Computer, who: Device = f.phone) => f.enroll(who, null, wide);

/** What the client makes of each answer: the value, unavailable (ask another route) or denied. */
async function session(f: Computer, lease: Lease) {
  const probe = await f.reader(lease);
  const read = async (request: object) => probe.state === 'ready'
    ? probe.value.read({ id: requestId(), ...request } as never) : probe;
  return {
    probe: probe.state,
    async list() {
      const reply = await read({ kind: 'discoverWorkspaces' });
      assert.equal(reply.state, 'ready');
      return (reply as { value: { workspaces: { workerId?: string; revision: string; label: string }[] } })
        .value.workspaces.map(item => item.label);
    },
    history: async (workerId?: string, revision = '0') => (await read({ kind: 'workspaces',
      command: { action: 'history', repoId, revision, ...(workerId ? { workerId } : { checkout: true }) } })).state,
  };
}

test('a lease for every conversation opens each current one, including one started later', macOnly, async t => {
  const f = await computer(t, { conversations: true });
  const lease = await enroll(f);
  assert.deepEqual(lease.enrollment.lease.read, granted);
  assert.equal(lease.enrollment.lease.write, undefined);
  const reads = await session(f, lease);
  assert.deepEqual(await reads.list(), ['Main', 'Fixture 1', 'Fixture 2']);
  for (const workerId of [undefined, ...f.targets.map(target => target.workerId)])
    assert.equal(await reads.history(workerId), 'ready');

  const started = f.worktree(3);
  assert.deepEqual(await reads.list(), ['Main', 'Fixture 1', 'Fixture 2', 'Fixture 3']);
  assert.equal(await reads.history(started.workerId), 'ready');
});

test('a conversation archived after it was listed is not read, and the lease carries on', macOnly, async t => {
  const f = await computer(t, { conversations: true });
  const reads = await session(f, await enroll(f));
  assert.equal((await reads.list()).length, 3);
  f.worktree(2, 'archived');
  assert.equal(await reads.history(f.targets[1]!.workerId), 'unavailable');
  assert.equal(await reads.history('01900000-0000-7000-8000-000000000009'), 'unavailable');
  assert.equal(await reads.history(undefined, 'an-older-main'), 'unavailable');
  assert.equal(await reads.history(f.targets[0]!.workerId), 'ready');
  assert.deepEqual(await reads.list(), ['Main', 'Fixture 1']);
});

test('Main turned off afterwards leaves the list and cannot be read', macOnly, async t => {
  const f = await computer(t, { conversations: true });
  const reads = await session(f, await enroll(f));
  assert.equal(await reads.history(), 'ready');
  f.settings.allowInPlace = false;
  assert.deepEqual(await reads.list(), ['Fixture 1', 'Fixture 2']);
  assert.equal(await reads.history(), 'unavailable');
  assert.equal(await reads.history(f.targets[0]!.workerId), 'ready');
});

test('a wide read never pages back and never sends', macOnly, async t => {
  const f = await computer(t, { conversations: true });
  f.takeControl(f.phone);
  const lease = await enroll(f);
  const older = JSON.stringify({ kind: 'paired-lan-read', binding: f.binding(lease), request: { id: requestId(),
    kind: 'workspaces', command: { action: 'history', repoId, revision: '0', workerId: f.targets[0]!.workerId,
      before: requestId() } } });
  assert.equal((await f.post(lease, PAIRED_LAN_READ_PATH, older)).status, 403);
  assert.equal((await f.route(lease).send(f.message(f.phone))).state, 'unavailable');
  assert.deepEqual(f.starts, []);

  // A device that also asks to send gets only the Workers it names.
  const both = await f.enroll(f.phone, f.targets.slice(0, 1), wide);
  assert.deepEqual(both.enrollment.lease.read, granted);
  assert.equal((await f.route(both).send(f.message(f.phone, f.targets[1]))).state, 'denied');
  assert.deepEqual(f.starts, []);
});

test('expiry, removal, unpairing and a changed pairing end a wide lease', macOnly, async t => {
  for (const end of ['expired', 'removed', 'unpaired', 'pairing'] as const) {
    const f = await computer(t, { conversations: true });
    const lease = await enroll(f), reads = await session(f, lease);
    assert.ok(lease.enrollment.lease.expiresAt - lease.enrollment.lease.issuedAt <= PAIRED_LAN_LEASE_MS);
    assert.equal(await reads.history(), 'ready', end);
    if (end === 'expired') f.advance(PAIRED_LAN_LEASE_MS + 1);
    else if (end === 'pairing') f.runtime.generation = 'b'.repeat(64);
    else {
      if (end === 'removed') f.removed.add(f.phone.record);
      else f.pairingState.unpaired = true;
      await f.service.refresh();
    }
    assert.equal(await reads.history(), 'denied', end);
    assert.equal((await session(f, lease)).probe, 'denied', end);
  }
});

test('a restart keeps a wide lease, and switching it off ends it', macOnly, async t => {
  const f = await computer(t, { conversations: true });
  const lease = await enroll(f);
  // What an agent from before this would open: the journal names no new shape.
  const journal = JSON.parse(await readFile(join(f.identity.directory, 'paired-lan-grants.json'), 'utf8'));
  assert.ok(LanReadPermission.safeParse(journal.active[0].enrollment.lease.read).success);
  await f.restartAgent();
  assert.equal(await (await session(f, lease)).history(f.targets[1]!.workerId), 'ready');

  f.allow.conversations = false;
  await f.restartAgent();
  assert.equal((await session(f, lease)).probe, 'denied');
  const narrow = await enroll(f, f.desktop);
  assert.deepEqual(narrow.enrollment.lease.read, { settings: true });
});

test('with the switch off, and for a device that does not ask, the lease stays as it was', macOnly, async t => {
  const history = { settings: true as const, history: { repoId, revision: '0', workerId: '01900000-0000-7000-8000-000000000001' } };
  const off = await computer(t);
  assert.deepEqual((await off.enroll(off.phone, null, { ...wide, read: history })).enrollment.lease.read, history);
  const on = await computer(t, { conversations: true });
  assert.deepEqual((await on.enroll(on.phone, null, { read: history })).enrollment.lease.read, history);
});

test('a staged offer for every conversation is withheld from an agent that stopped taking them', macOnly, async t => {
  const f = await computer(t, { conversations: true });
  await f.service.refresh();
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const created = await f.control(f.phone, '', 'POST', { computerId, release: 'client-release', read: { settings: true },
    publicKey: key.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), ...wide });
  const challenge = await created.json();
  assert.equal(challenge.offer.conversations, true);
  assert.equal((await f.control(f.phone, '/requests/' + challenge.id + '/proof', 'PUT', { signature: 'AAAAAAAA' })).status, 204);
  const pending = (query: string) => f.app.request('/pending' + query, { headers: { Authorization: 'Bearer synthetic-host' } });
  assert.equal((await pending('?conversations=1')).status, 200);
  assert.equal((await pending('')).status, 204);
});

/** The shared client enrollment and store, as Desktop and the phone run them. */
function client(f: Computer, fetcher: typeof fetch, write?: LanClientSelection['write']) {
  const keys = new Map<string, KeyObject>();
  let saved: string | null = null;
  const selection: LanClientSelection = { revision: '1', scope: { accountId, deviceId: f.phone.name, computerId, protocol: 1 },
    generation: f.runtime.generation, daemonRelease: f.runtime.daemonRelease, release: 'client-release',
    read: { settings: true }, conversations: true, write, identity: f.phone.credential };
  const enrollment = pairedLanClientEnrollment({ enabled: true, apiUrl, signal: AbortSignal.timeout(20_000), fetch: fetcher,
    now: f.now, current: () => selection, wait: async () => { await f.service.refresh(); },
    protectedClient: pairedLanClientStore({ current: () => selection, now: f.now,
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
      } }) });
  return async () => {
    await f.service.refresh();
    await enrollment.refresh();
    return (await enrollment.active())?.enrollment.lease.read;
  };
}

test('the shared client installs a wide lease, and falls back where the control plane cannot take the offer', macOnly, async t => {
  const f = await computer(t, { conversations: true });
  assert.deepEqual(await client(f, f.fetcher)(), granted);

  const older = await computer(t, { conversations: true });
  let refused = 0;
  const before: typeof fetch = async (input, init) => {
    if (init?.method === 'POST' && typeof init.body === 'string' && init.body.includes('"conversations"')) {
      refused++;
      return new Response(null, { status: 400 });
    }
    return older.fetcher(input, init);
  };
  assert.deepEqual(await client(older, before)(), { settings: true });
  assert.equal(refused, 1);
});

test('a control plane from before sending too gets the offer without either field', macOnly, async t => {
  const f = await computer(t, { conversations: true });
  const refused: string[][] = [];
  const oldest: typeof fetch = async (input, init) => {
    const body = init?.method === 'POST' && typeof init.body === 'string' ? init.body : '';
    const fields = ['"conversations"', '"write"'].filter(name => body.includes('"publicKey"') && body.includes(name));
    if (fields.length) {
      refused.push(fields);
      return new Response(null, { status: 400 });
    }
    return f.fetcher(input, init);
  };
  f.takeControl(f.phone);
  assert.deepEqual(await client(f, oldest, { worktrees: f.targets })(), { settings: true });
  assert.deepEqual(refused, [['"conversations"', '"write"']]);
});
