import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { hostWriteFixture, pause, until } from './hostWriteHarness.js';

// Desktop's sends to a computer that is another Mac, through the same delivery path as same-Mac ones.
const macOnly = { skip: process.platform !== 'darwin', timeout: 90_000 };
type Fixture = Awaited<ReturnType<typeof hostWriteFixture>>;

const failed = (f: Fixture, workerId = f.workers[0]!) => {
  const row = f.rowFor(workerId);
  return [...row.messages, ...row.queue].some(message => message.delivery?.retryable);
};
/** Accepted, gone from Desktop's saved messages, and run once. */
const delivered = async (f: Fixture, count = 1) => {
  await until(() => f.acceptedAt.size === count, 'acceptance', 15_000);
  await f.lanes.drain();
  await pause(100);
  assert.equal(f.starts.length, count);
  assert.equal(new Set(f.starts).size, count);
  for (const id of f.starts) assert.equal(f.accepted(id), 1);
  assert.deepEqual(await f.saved(), []);
};
/** Sends one more message and says how long acceptance took. */
const timed = async (f: Fixture, text: string) => {
  const started = performance.now(), count = f.acceptedAt.size + 1;
  await f.send(f.workers[0]!, text);
  await delivered(f, count);
  return f.acceptedAt.get(f.ids.get(text)!)! - started;
};

test('with control held, a message goes over Wi-Fi instead of the relay', macOnly, async t => {
  const f = await hostWriteFixture(t, 2, { wifi: {} });
  await f.send(f.workers[0]!);
  await delivered(f);
  assert.deepEqual(f.relayed, []);
});

test('with the relay away, a message is sent over Wi-Fi and its reply is read back', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: {} });
  await f.relayDown();
  assert.equal(f.rowFor(f.workers[0]!).composerNotice, 'Relay unreachable. Messages go to your computer over Wi-Fi.');
  await f.send(f.workers[0]!);
  await delivered(f);
  await until(() => JSON.stringify(f.rowFor(f.workers[0]!).messages).includes('Fixture reply'), 'the reply', 15_000);
  assert.deepEqual(f.relayed, []);
});

test('a Mac that cannot be reached or answers slowly does not hold a send up', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: {} });
  const { network, reads } = f.lan!;
  // Also what a locked screen or a refused Local Network permission look like.
  network.reachable = false;
  assert.ok(await timed(f, 'Unreachable') < 1500);
  const posts = network.posts;
  assert.ok(await timed(f, 'Still unreachable') < 1000);
  assert.equal(network.posts, posts, 'not asked again until it answers a check');

  network.reachable = true;
  network.delayMs = 3000;
  await reads.tick();
  assert.ok(await timed(f, 'Slow') < 1000, 'a Mac that answered its check slowly is not waited for');

  network.delayMs = 0;
  await reads.tick();
  network.delayMs = 3000;
  assert.ok(await timed(f, 'Slow without warning') < 2500, 'one send waits its second and moves on');
  assert.deepEqual(f.relayed, f.starts);
});

test('a lost Wi-Fi reply is settled by a relay receipt without sending again', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: {} });
  f.hooks.dropTurnFrames = true;
  f.hooks.send = async run => { await run(); throw new Error('lost'); };
  await f.send(f.workers[0]!);
  await delivered(f);
  assert.ok(f.relayReceipts.includes(f.starts[0]!));
  assert.deepEqual(f.relayed, []);
});

test('a judged refusal keeps the message, and Retry sends it once', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: {} });
  f.hooks.send = run => { f.hooks.send = undefined; f.takeControlOnPhone(); return run(); };
  await f.send(f.workers[0]!);
  await until(() => failed(f), 'the refusal');
  await pause(200);
  assert.equal(f.starts.length, 0);
  assert.deepEqual(f.relayed, []);
  assert.deepEqual(f.relayReceipts, []);
  const [kept] = await f.saved();
  assert.match(kept!.error!, /was not sent\. It is saved here\. Retry/);
  await f.workbench.call('retryDelivery', { workspaceId: f.rowFor(f.workers[0]!).id, id: kept!.request.id });
  await delivered(f);
});

test('a server certificate that fails the pin keeps the message out of both routes', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: {} });
  f.lan!.network.wrongWritePin = true;
  await f.send(f.workers[0]!);
  await until(() => failed(f), 'the certificate refusal');
  assert.deepEqual(f.starts, []);
  assert.deepEqual(f.relayed, []);
  assert.equal((await f.saved()).length, 1);
});

test('a Wi-Fi lease only covers listed worktrees and loses its write grant when control moves', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: {} });
  const writes = f.lan!.reads.writes!;
  const target = { repoId: f.repoId, workerId: f.workers[0]! };
  assert.equal(writes.covers(target), true);
  assert.equal(writes.covers({ ...target, repoId: 'fixture/other' }), false);
  f.takeControlOnPhone();
  await until(() => !writes.covers(target), 'the desktop to observe the new controller');
  await f.relayDown();
  assert.equal(writes.covers(target), false);
});

test('with a Wi-Fi write lease, remote Main still sends through the relay', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { main: true, wifi: {} });
  await f.sendMain();
  await delivered(f);
  assert.deepEqual(f.relayed, f.starts);
  assert.equal(f.requests.get(f.starts[0]!)?.mode, 'in-place');
});

test('a computer that could not judge a send is asked for a new lease', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: {} });
  const { asked, reads } = f.lan!;
  f.forgetHolder();
  await f.send(f.workers[0]!);
  await delivered(f);
  assert.deepEqual(f.relayed, f.starts);
  const before = asked.offers;
  f.takeControlOnDesktop();
  await pause(60);
  await reads.tick();
  assert.equal(asked.offers, before + 1);
});

test('a lease that came without sending is asked for again, less often each time', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: { refused: true } });
  const { asked, sends, reads } = f.lan!;
  const target = { repoId: f.repoId, workerId: f.workers[0]! };
  const tick = async (advance = 0) => { f.advance(advance); await pause(60); await reads.tick(); };
  f.takeControlOnDesktop();
  await tick();
  const first = asked.offers;
  await tick();
  await tick(20_000);
  assert.equal(asked.offers, first);
  await tick(11_000);
  assert.equal(asked.offers, first + 1);
  await tick(31_000);
  assert.equal(asked.offers, first + 1);
  sends.allowed = true;
  await tick(30_000);
  await until(() => !!reads.writes?.covers(target), 'sending to be granted');
  assert.equal(asked.offers, first + 2);
  await tick(20 * 60_000);
  assert.equal(asked.offers, first + 2, 'a granted lease is left alone');
});

test('a flapping relay neither loses nor repeats messages, and idle costs nothing', macOnly, async t => {
  const f = await hostWriteFixture(t, 4, { wifi: {} });
  const { network, asked, reads } = f.lan!;
  let count = 0;
  for (let round = 0; round < 6; round++) {
    const sends = Promise.all(f.workers.map(workerId => f.send(workerId, `Flap ${round} ${workerId}`)));
    // Drop or restore the relay at a different point in each round's sends.
    await pause(round * 7 % 20);
    if (round % 2) await f.relayUp(); else await f.relayDown();
    await sends;
    count += f.workers.length;
    await until(() => f.acceptedAt.size === count, `round ${round}`, 30_000);
    await reads.tick();
  }
  await delivered(f, count);
  assert.equal(f.workers.some(workerId => failed(f, workerId)), false);

  for (let settle = 0; settle < 3; settle++) { await pause(60); await reads.tick(); }
  await pause(300);
  const offers = asked.offers;
  let posts = network.posts;
  await pause(500);
  assert.equal(network.posts, posts, 'nothing waiting means nothing is sent to the Mac');
  for (let tick = 0; tick < 3; tick++) await reads.tick();
  posts += 3;
  assert.equal(network.posts, posts, 'a check is the one read probe it was before');
  assert.equal(asked.offers, offers, 'and asks for no new lease');
});

test('without the switch nothing is sent over Wi-Fi', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: { writes: false } });
  assert.equal(f.lan!.reads.writes, undefined);
  await f.send(f.workers[0]!);
  await delivered(f);
  assert.deepEqual(f.relayed, f.starts);
});

test('on the computer itself the same-Mac route is used and Wi-Fi is not', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { wifi: { sameMac: true } });
  await f.lan!.reads.tick();
  // With the relay away neither route is hurried, so a busy machine cannot move this one.
  await f.relayDown();
  assert.equal(f.rowFor(f.workers[0]!).composerNotice, 'Relay unreachable. Messages go straight to this Mac.');
  await f.send(f.workers[0]!);
  await delivered(f);
  assert.deepEqual(f.relayed, []);
  assert.equal(f.lan!.network.posts, 0);
  assert.equal(f.lan!.asked.offers, 0);
});
