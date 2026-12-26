import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { HOSTED_API_URL, HOST_READ_CONTROL_PATH, SAME_HOST_OFFLINE_READ_MS, type HostReadEvidence } from '@lucidity/shared';
import { HostReadGrants } from './grants.js';
import { RelayHostReadEnrollment, hostReadLocalBinding } from './relayEnrollment.js';

const macOnly = { skip: process.platform !== 'darwin' };
const original = { apiUrl: HOSTED_API_URL, apiKey: 'luc_pc_' + '1'.repeat(64), computerId: 'paired', version: '0.18.0', protocol: 5 };
const token = 'a'.repeat(64);
const signal = new AbortController().signal;

async function fixture(t: TestContext) {
  const root = await mkdtemp('/private/tmp/lucidity-enrollment.');
  t.after(() => rm(root, { recursive: true, force: true }));
  let installed = original;
  let now = 100;
  const local = hostReadLocalBinding(original)!;
  const evidence: HostReadEvidence = {
    ...local, accountId: '10000000-0000-4000-8000-000000000010', deviceId: 'registered',
    desktop: '2'.repeat(64), desktopProof: '3'.repeat(64), hostProof: '4'.repeat(64),
    pairedAt: new Date(0).toISOString(), release: 'desktop-release', id: randomUUID(), issuedAt: 100, expiresAt: 5000,
    tokenDigest: createHash('sha256').update(token).digest('hex'),
  };
  const open = () => HostReadGrants.open({ root, now: () => now, currentBinding: () => undefined,
    local: () => hostReadLocalBinding(installed) });
  const refresh = (grants: HostReadGrants, fetch: typeof globalThis.fetch = async (url, opts) => {
    assert.equal(String(url), HOSTED_API_URL + HOST_READ_CONTROL_PATH);
    assert.deepEqual(opts?.headers, { Authorization: `Bearer ${original.apiKey}` });
    assert.equal(opts?.redirect, 'error');
    return Response.json(evidence);
  }) => new RelayHostReadEnrollment({ grants, fetch, scope: () => ({ settings: true }), installation: () => installed });
  return { open, refresh, evidence, setTime: (time: number) => { now = time; },
    switchTo: (overrides: Partial<typeof original>) => { installed = { ...original, ...overrides }; } };
}

test('observed device key, pair or version replacement durably invalidates the cached control grant', macOnly, async t => {
  for (const [name, change] of [
    ['different account credential', { apiKey: 'luc_pc_' + '2'.repeat(64) }],
    ['different paired computer', { computerId: 'replacement' }],
    ['daemon downgrade', { version: '0.17.0' }],
  ] as const) {
    await t.test(name, async sub => {
      const f = await fixture(sub);
      const store = await f.open();
      assert.equal(await f.refresh(store).refresh(signal), 'ready');
      assert.ok((await f.open()).session(token));
      f.switchTo(change);
      assert.equal((await f.open()).session(token), undefined);
      f.switchTo({});
      assert.equal((await f.open()).session(token), undefined);
    });
  }
});

test('a delayed control reply cannot restore a grant after the installation changes', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  assert.equal(await f.refresh(store).refresh(signal), 'ready');
  let reply!: (response: Response) => void;
  const waiting = f.refresh(store, () => new Promise(resolve => { reply = resolve; })).refresh(signal);
  f.switchTo({ computerId: 'replacement' });
  reply(Response.json(f.evidence));
  assert.equal(await waiting, 'denied');
  f.switchTo({});
  assert.equal((await f.open()).session(token), undefined);
});

test('a delayed valid poll cannot undo local revocation', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  assert.equal(await f.refresh(store).refresh(signal), 'ready');
  let reply!: (response: Response) => void;
  const waiting = f.refresh(store, () => new Promise(resolve => { reply = resolve; })).refresh(signal);
  await store.revoke();
  reply(Response.json(f.evidence));
  assert.equal(await waiting, 'denied');
  assert.equal(store.session(token), undefined);
  assert.equal((await f.open()).session(token), undefined);
});

test('revoked relay offers stay retired across fresh polls and reopen', macOnly, async t => {
  const f = await fixture(t);
  let offered = f.evidence;
  const poll = (store: HostReadGrants) => f.refresh(store, async () => Response.json(offered)).refresh(signal);

  const first = await f.open();
  assert.equal(await poll(first), 'ready');
  await first.revoke();
  assert.equal(await poll(first), 'denied');
  assert.equal(first.session(token), undefined);
  const reopened = await f.open();
  assert.equal(await poll(reopened), 'denied');
  assert.equal(reopened.session(token), undefined);
  offered = { ...f.evidence, id: randomUUID() };
  assert.equal(await poll(reopened), 'denied');

  const replacement = 'b'.repeat(64);
  offered = { ...f.evidence, id: randomUUID(), tokenDigest: createHash('sha256').update(replacement).digest('hex') };
  assert.equal(await poll(reopened), 'ready');
  const active = reopened.session(replacement);
  assert.ok(active);
  assert.equal(await poll(reopened), 'ready');
  assert.deepEqual(reopened.session(replacement), active);
  // Retirement survives accepting another genuine offer at the same clock tick.
  const again = await f.open();
  offered = f.evidence;
  assert.equal(await poll(again), 'denied');
  assert.equal(again.session(token), undefined);
  assert.deepEqual(again.session(replacement), active);
});

test('the retirement cap preserves live entries and allows enrollment after they expire', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  const issued = (serial: number) => ({ ...f.evidence, id: randomUUID(),
    tokenDigest: createHash('sha256').update(String(serial)).digest('hex') });
  const accept = (grants: HostReadGrants, offer: HostReadEvidence) =>
    grants.acceptRelay(offer, { settings: true }, grants.revision, () => true);
  const first = issued(0);
  assert.equal(await accept(store, first), true);
  for (let serial = 1; serial < 32; serial++) assert.equal(await accept(store, issued(serial)), true);
  assert.equal(await accept(store, issued(32)), false);
  const reopened = await f.open();
  assert.equal(await accept(reopened, first), false);
  assert.equal(await accept(reopened, issued(33)), false);
  f.setTime(f.evidence.expiresAt);
  assert.equal(await accept(reopened, { ...issued(34), issuedAt: f.evidence.expiresAt, expiresAt: f.evidence.expiresAt + 100 }), true);
});

test('a delayed poll cannot overwrite or revoke a newer grant', macOnly, async t => {
  for (const status of [200, 204]) {
    await t.test(String(status), async sub => {
      const f = await fixture(sub);
      const store = await f.open();
      assert.equal(await f.refresh(store).refresh(signal), 'ready');
      let reply!: (response: Response) => void;
      const waiting = f.refresh(store, () => new Promise(resolve => { reply = resolve; })).refresh(signal);
      const replacement = 'b'.repeat(64);
      const renew = f.refresh(store, async () => Response.json({ ...f.evidence, id: randomUUID(),
        tokenDigest: createHash('sha256').update(replacement).digest('hex') }));
      assert.equal(await renew.refresh(signal), 'ready');
      reply(status === 200 ? Response.json(f.evidence) : new Response(null, { status }));
      assert.equal(await waiting, 'denied');
      assert.ok(store.session(replacement));
      const reopened = await f.open();
      assert.equal(reopened.session(token), undefined);
      assert.ok(reopened.session(replacement));
    });
  }
});

test('a replacement control offer retires the old bearer across restart', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  assert.equal(await f.refresh(store).refresh(signal), 'ready');
  const replacement = 'b'.repeat(64);
  const renew = f.refresh(store, async () => Response.json({ ...f.evidence, id: randomUUID(),
    tokenDigest: createHash('sha256').update(replacement).digest('hex') }));
  assert.equal(await renew.refresh(signal), 'ready');
  const reopened = await f.open();
  assert.equal(reopened.session(token), undefined);
  assert.ok(reopened.session(replacement));
});

const expiry = (f: { evidence: HostReadEvidence }) => f.evidence.issuedAt + SAME_HOST_OFFLINE_READ_MS;

test('an identical valid refresh keeps the grant readable and preserves its original expiry', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  const client = f.refresh(store);
  assert.equal(await client.refresh(signal), 'ready');
  const path = join(store.directory, 'grant.json');
  const original = await stat(path);
  const pending = client.refresh(signal);
  await new Promise<void>(resolve => setImmediate(resolve));
  const during = store.session(token);
  assert.equal(await pending, 'ready');
  assert.equal(during?.lease.expiresAt, expiry(f));
  assert.equal((await stat(path)).ino, original.ino);
  const reopened = await f.open();
  assert.equal(reopened.session(token)?.lease.expiresAt, expiry(f));
  assert.equal(await reopened.acceptRelay(f.evidence, { settings: true, conversations: undefined }, reopened.revision, () => true), true);
  assert.equal((await stat(path)).ino, original.ino);
  f.setTime(f.evidence.expiresAt);
  assert.equal(await f.refresh(reopened).refresh(signal), 'denied');
  assert.equal((await f.open()).session(token), undefined);
});

test('the same evidence with a changed scope replaces the stored permissions', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  assert.equal(await f.refresh(store).refresh(signal), 'ready');
  assert.equal(await store.acceptRelay(f.evidence, { conversations: true }, store.revision, () => true), true);
  const reopened = await f.open();
  assert.equal(reopened.session(token)?.lease.settings, undefined);
  assert.equal(reopened.session(token)?.lease.conversations, true);
});

test('network loss preserves the bounded grant and explicit control denial removes it', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  assert.equal(await f.refresh(store).refresh(signal), 'ready');
  const unavailable = f.refresh(store, async () => { throw Error('fixture offline'); });
  assert.equal(await unavailable.refresh(signal), 'unavailable');
  assert.ok(store.session(token));
  const denied = f.refresh(store, async () => new Response(null, { status: 403 }));
  assert.equal(await denied.refresh(signal), 'denied');
  assert.equal((await f.open()).session(token), undefined);
});

test('an accepted grant outlives its offer and ends at the offline limit, also after a restart', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  assert.equal(await f.refresh(store).refresh(signal), 'ready');
  f.setTime(f.evidence.expiresAt);
  // Once the offer has lapsed an empty relay says nothing about the grant, for example with Desktop closed.
  const empty = f.refresh(store, async () => new Response(null, { status: 204 }));
  assert.equal(await empty.refresh(signal), 'unavailable');
  f.setTime(expiry(f) - 1);
  assert.ok((await f.open()).session(token));
  f.setTime(expiry(f));
  assert.equal(store.session(token), undefined);
  assert.equal((await f.open()).session(token), undefined);
});

test('a withdrawn offer and a later refusal end a grant at once; a replaced offer does not', macOnly, async t => {
  // 503 is how a newer relay says "not ready yet"; this mapping is the one already released.
  for (const [status, lapsed, kept] of [[204, false, false], [403, true, false], [404, true, false], [409, false, true],
    [503, false, true], [503, true, true]] as const) {
    await t.test(`${status}${lapsed ? ' after the offer lapsed' : ''}`, async sub => {
      const f = await fixture(sub);
      const store = await f.open();
      assert.equal(await f.refresh(store).refresh(signal), 'ready');
      if (lapsed) f.setTime(f.evidence.expiresAt);
      const reply = f.refresh(store, async () => new Response(null, { status }));
      assert.equal(await reply.refresh(signal), kept ? 'unavailable' : 'denied');
      assert.equal(!!(await f.open()).session(token), kept);
    });
  }
});
