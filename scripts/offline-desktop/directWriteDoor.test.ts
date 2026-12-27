import assert from 'node:assert/strict';
import test from 'node:test';
import type { DirectGrant } from '../../apps/daemon/src/room/directWriteDoor.js';
import { freezeCodeSend, type CodeReadScope } from '../../packages/shared/src/index.js';
import { hash, hostWriteFixture, until } from './hostWriteHarness.js';

const macOnly = { skip: process.platform !== 'darwin' };
type Fixture = Awaited<ReturnType<typeof hostWriteFixture>>;

const target = (f: Fixture) => ({ repoId: f.repoId, workerId: f.workers[0]! });
const message = (scope: CodeReadScope, f: Fixture, count = 1) => freezeCodeSend(scope, {
  id: `01900000-0000-7000-a000-${String(count).padStart(12, '0')}`, kind: 'code', ...target(f), prompt: 'Fixture message',
  senderKind: 'human', queue: true, stream: true, expectedConversationRevision: '0',
}, hash);
const direct = async (f: Fixture) => {
  const route = await f.writes.route(target(f));
  assert.ok(route);
  return route;
};
/** A grant as another transport would build one, bound to whoever holds control now. */
const lanGrant = (f: Fixture): DirectGrant => {
  const holder = f.door.holder()!;
  return { accountId: holder.accountId, computerId: f.installed.computerId, deviceId: holder.deviceId,
    protocol: f.installed.protocol, version: f.installed.version, pairingGeneration: 'lan-pairing',
    controllerGeneration: holder.generation, expiresAt: f.now() + 60_000, worktrees: [target(f)] };
};
const scopeOf = (grant: DirectGrant): CodeReadScope => ({ accountId: grant.accountId, computerId: grant.computerId,
  deviceId: grant.deviceId, protocol: grant.protocol });

test('with the relay up, a direct send is admitted once and the relay sees its output', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const route = await direct(f);
  const frozen = message(route.scope, f);
  assert.equal((await route.send(frozen)).state, 'receipt');
  await until(() => f.starts.length === 1, 'the turn to start');
  await f.lanes.drain();
  assert.equal((await route.send(frozen)).state, 'receipt');
  f.queue.enqueue(JSON.parse(frozen.body));
  await f.lanes.drain();
  assert.deepEqual(f.starts, [frozen.id]);
  assert.equal(f.accepted(frozen.id), 1);
  assert.ok(f.published.has(frozen.id));
  assert.deepEqual(f.relayed, []);
});

test('with the relay up, a phone taking control stops direct sends at once', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const route = await direct(f);
  f.takeControlOnPhone();
  assert.equal((await route.send(message(route.scope, f))).state, 'denied');
  assert.equal(await f.writes.route(target(f)), undefined);
  assert.deepEqual(f.starts, []);
});

test('a phone taking control before admission refuses the direct send', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const route = await direct(f);
  f.hooks.send = run => { f.takeControlOnPhone(); return run(); };
  assert.equal((await route.send(message(route.scope, f))).state, 'denied');
  assert.deepEqual(f.starts, []);
});

test('a phone taking control after admission never turns an accepted message into a refusal', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const route = await direct(f);
  const enqueue = f.queue.enqueue.bind(f.queue);
  f.queue.enqueue = request => { enqueue(request); f.takeControlOnPhone(); };
  const frozen = message(route.scope, f);
  assert.equal((await route.send(frozen)).state, 'unavailable');
  await f.lanes.drain();
  assert.deepEqual(f.starts, [frozen.id]);
  assert.equal(f.accepted(frozen.id), 1);
});

test('a relay link that goes quiet keeps the direct route, and a late renewal does not refuse it', macOnly, async t => {
  const f = await hostWriteFixture(t);
  // Well past the relay's controller lease, with the computer's socket still looking open.
  f.advance(60_000);
  const route = await direct(f);
  f.hooks.send = run => { f.takeControlOnDesktop(); return run(); };
  assert.equal((await route.send(message(route.scope, f))).state, 'receipt');
  await f.lanes.drain();
  assert.equal(f.starts.length, 1);
});

test('when the relay names nobody, a direct send is left unjudged', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const grant = lanGrant(f);
  f.desktopDown();
  assert.equal(f.door.access(grant, target(f)), 'unknown');
  assert.equal((await f.door.send('lan', () => grant, message(scopeOf(grant), f))).state, 'unavailable');
  assert.deepEqual(f.starts, []);
});

test('a reopened relay link decides nothing until it says who holds control', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const grant = lanGrant(f);
  f.daemonDown();
  assert.equal(f.door.access(grant, target(f)), 'allowed');
  // The relay can already forward another device's message here, before it says that device took over.
  f.daemonOpened();
  assert.equal(f.door.access(grant, target(f)), 'unknown');
  assert.equal((await f.door.send('lan', () => grant, message(scopeOf(grant), f))).state, 'unavailable');
  assert.deepEqual(f.starts, []);
  // The link dropping again before it registers changes nothing about who was named last.
  f.daemonLost();
  assert.equal(f.door.access(grant, target(f)), 'allowed');
});

test('another transport goes through the same door with its own grant', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const grant = lanGrant(f), frozen = message(scopeOf(grant), f);
  assert.equal(f.door.access(grant, target(f)), 'allowed');
  assert.equal((await f.door.send('lan', () => grant, frozen)).state, 'receipt');
  assert.equal((await f.door.receipt('lan', () => grant, frozen)).state, 'receipt');
  await f.lanes.drain();
  assert.deepEqual(f.starts, [frozen.id]);

  const other = { ...target(f), workerId: '01900000-0000-7000-8000-000000000999' };
  assert.equal(f.door.access(grant, other), 'refused');
  assert.equal(f.door.access({ ...grant, expiresAt: f.now() }, target(f)), 'refused');
  assert.equal(f.door.access(undefined, target(f)), 'refused');

  // Revoked after the door's first look and before the message is saved.
  let live: DirectGrant | undefined = grant;
  f.hooks.send = run => { live = undefined; return run(); };
  assert.equal((await f.door.send('lan', () => live, message(scopeOf(grant), f, 2))).state, 'denied');
  f.hooks.send = undefined;

  f.takeControlOnPhone();
  assert.equal((await f.door.send('lan', () => grant, message(scopeOf(grant), f, 3))).state, 'denied');
  f.takeControlOnDesktop();
  // Control came back under a new tenure, so the old grant is stale rather than refused.
  assert.equal(f.door.access(grant, target(f)), 'unknown');
  assert.equal((await f.door.send('lan', () => grant, message(scopeOf(grant), f, 4))).state, 'unavailable');
  const renewed = lanGrant(f);
  assert.equal((await f.door.send('lan', () => renewed, message(scopeOf(renewed), f, 5))).state, 'receipt');
  await f.lanes.drain();
  assert.equal(f.starts.length, 2);
});

test('uploads a direct message names are bound to it, and released when it is not saved', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const grant = lanGrant(f);
  const upload = '01900000-0000-7000-b000-000000000001';
  const withUpload = (count: number) => freezeCodeSend(scopeOf(grant), {
    ...JSON.parse(message(scopeOf(grant), f, count).body), uploadedFiles: [upload] }, hash);
  const send = (frozen: ReturnType<typeof withUpload>) => f.door.send('lan', () => grant, frozen);
  assert.equal((await send(withUpload(1))).state, 'unavailable', 'an upload this Mac cannot read is left to the relay');
  let released = 0;
  const files = [{ fileId: upload, name: 'a.pdf', mediaType: 'application/pdf' as const, size: 1, md5: '0'.repeat(32) }];
  f.hooks.uploads = () => ({ files, attachments: [], release: async () => { released++; } });
  assert.equal((await send(withUpload(2))).state, 'receipt');
  assert.equal(released, 0);
  f.hooks.uploads = () => { f.takeControlOnPhone(); return { files, attachments: [], release: async () => { released++; } }; };
  assert.equal((await send(withUpload(3))).state, 'denied');
  assert.equal(released, 1);
});
