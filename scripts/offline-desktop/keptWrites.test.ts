import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';
import { SAME_HOST_OFFLINE_WRITE_MS } from '../../packages/shared/src/index.js';
import { hostWriteFixture, pause, until } from './hostWriteHarness.js';

const macOnly = { skip: process.platform !== 'darwin' };
type Fixture = Awaited<ReturnType<typeof hostWriteFixture>>;

const direct = 'Offline. Messages go straight to this Mac.';
const waits = 'Offline. Reading from this Mac. A draft waits here until you reconnect.';

const exists = (path: string) => access(path).then(() => true, () => false);
const gone = async (f: Fixture) => {
  for (let i = 0; i < 400 && await exists(f.keptPath); i++) await pause(5);
  assert.equal(await exists(f.keptPath), false, 'nothing is left saved');
};
/** The relay is down and the offer is on disk. */
const offline = async (t: Parameters<typeof hostWriteFixture>[0], keep = true) => {
  const f = await hostWriteFixture(t, 1, { keep });
  await f.relayDown();
  if (keep) for (let i = 0; i < 400 && !await exists(f.keptPath); i++) await pause(5);
  return f;
};
/** Waits for the reopened Desktop to list and load the worktree from this Mac. */
const reopened = async (f: Fixture, notice: string) => {
  const workerId = f.workers[0]!;
  await until(() => !!f.workbench.snapshot.workspaces.find(row => row.workerId === workerId), 'the offline list');
  await f.workbench.call('activate', { workspaceId: f.rowFor(workerId).id });
  await until(() => f.rowFor(workerId).composerNotice === notice, `the notice "${notice}"`);
  return f.rowFor(workerId);
};
const delivered = async (f: Fixture) => {
  await until(() => f.acceptedAt.size === 1, 'acceptance', 15_000);
  await f.lanes.drain();
  await pause(100);
  assert.equal(f.starts.length, 1);
  assert.equal(f.accepted(f.starts[0]!), 1);
  assert.deepEqual(await f.saved(), []);
};
const cannotSend = async (f: Fixture) => {
  const row = await reopened(f, waits);
  await pause(100);
  assert.ok(!row.canSend && !row.canQueue && !row.writable);
  await assert.rejects(async () => f.send(f.workers[0]!));
  assert.equal(f.starts.length, 0);
};

test('reopened with no relay, Desktop sends to this Mac once and shows the reply', macOnly, async t => {
  const f = await offline(t);
  await f.restartDesktop();
  const row = await reopened(f, direct);
  assert.ok(row.canQueue);
  const offers = f.calls.length;
  await f.send(f.workers[0]!);
  await delivered(f);
  await until(() => f.rowFor(f.workers[0]!).messages.some(message => message.text === 'Fixture reply'), 'the reply');
  assert.deepEqual(f.relayed, []);
  assert.equal(f.calls.length, offers, 'no new offer was made');
  assert.deepEqual(f.errors, []);
});

test('what is saved holds no readable token', macOnly, async t => {
  const f = await offline(t);
  const saved = await readFile(f.keptPath);
  assert.ok(!saved.includes('token') && !saved.includes('offers'));
});

test('an orderly close waits for the final encrypted offer', macOnly, async t => {
  const f = await offline(t);
  await f.writes.tick();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.sealed.beforeEncrypt = () => {
    entered.resolve();
    return release.promise;
  };
  let reopenedDesktop = false;
  const restart = f.restartDesktop(() => { reopenedDesktop = true; });
  try {
    await entered.promise;
    assert.equal(reopenedDesktop, false);
  } finally {
    release.resolve();
    await restart;
  }
  await reopened(f, direct);
});

test('a running turn can be stopped after reopening offline', macOnly, async t => {
  const f = await offline(t);
  const stop = new AbortController();
  f.hooks.execute = async id => {
    f.inFlight.set(id, stop);
    await new Promise<void>(resolve => {
      if (stop.signal.aborted) resolve();
      else stop.signal.addEventListener('abort', () => resolve(), { once: true });
    });
    f.inFlight.delete(id);
    f.emit(id, { type: 'cancelled' });
  };
  await f.restartDesktop();
  const workerId = f.workers[0]!;
  const row = await reopened(f, direct);
  try {
    await f.send(workerId);
    await until(() => f.rowFor(workerId).canStopHere === true && !!f.rowFor(workerId).activeTurnId, 'a turn to stop');
    const stopping = f.workbench.call('stop', { workspaceId: row.id });
    f.workbench.reconcile();
    await stopping;
    await until(() => !f.rowFor(workerId).hasActiveTurn, 'the stopped turn');
    assert.equal(stop.signal.aborted, true);
    assert.deepEqual(f.relayed, []);
  } finally { stop.abort(); }
});

test('a message saved before the restart runs once', macOnly, async t => {
  for (const arrived of [false, true]) await t.test(arrived ? 'the agent had taken it' : 'it never left', async t => {
    const f = await offline(t);
    // Either the agent takes it and Desktop closes before hearing, or it never reaches the agent.
    let reached = false;
    f.hooks.send = async run => {
      if (arrived) { await run(); return new Promise<never>(() => {}); }
      reached = true;
      throw new Error('lost');
    };
    await f.send(f.workers[0]!);
    await until(() => arrived ? f.starts.length === 1 : reached, 'the first attempt');
    assert.equal((await f.saved()).length, 1);
    await f.restartDesktop(() => { f.hooks.send = undefined; });
    await delivered(f);
    assert.deepEqual(f.relayed, []);
  });
});

test('the relay coming back keeps a message that was waiting from the offline view', macOnly, async t => {
  const f = await offline(t);
  f.hooks.send = async () => { throw new Error('lost'); };
  await f.restartDesktop();
  await reopened(f, direct);
  await f.send(f.workers[0]!);
  await f.relayUp();
  await delivered(f);
  assert.deepEqual(f.relayed, f.starts);
});

test('saved offers end when they would have, however the clock is set', macOnly, async t => {
  for (const [name, between] of [
    ['a day later', (f: Fixture) => f.advance(SAME_HOST_OFFLINE_WRITE_MS + 1)],
    ['the clock moved back', (f: Fixture) => f.setClock(-2 * 60 * 60_000)],
    ['a day of running with the clock held', (f: Fixture) => { f.advance(SAME_HOST_OFFLINE_WRITE_MS + 1); f.setClock(-SAME_HOST_OFFLINE_WRITE_MS); }],
  ] as const) await t.test(name, async t => {
    const f = await offline(t);
    await f.restartDesktop(() => between(f));
    await cannotSend(f);
    await gone(f);
  });
});

test('saved offers that expire while Desktop is open are removed', macOnly, async t => {
  const f = await offline(t);
  await f.restartDesktop();
  await reopened(f, direct);
  f.advance(SAME_HOST_OFFLINE_WRITE_MS);
  await f.writes.tick();
  await gone(f);
  assert.equal(f.rowFor(f.workers[0]!).composerNotice, waits);
});

test('another account, another pairing or data that cannot be read gets nothing', macOnly, async t => {
  for (const [name, between] of [
    ['paired again', (f: Fixture) => f.pairAgain()],
    ['corrupt', (f: Fixture) => writeFileSync(f.keptPath, 'not encrypted')],
    ['cannot decrypt', (f: Fixture) => { f.sealed.readable = false; }],
    ['no secure storage', (f: Fixture) => { f.sealed.available = false; }],
  ] as const) await t.test(name, async t => {
    const f = await offline(t);
    await f.restartDesktop(() => between(f));
    await cannotSend(f);
    await gone(f);
  });
  await t.test('another account', async t => {
    const f = await offline(t);
    await f.restartDesktop(() => f.signInAsAnother());
    await gone(f);
    await pause(100);
    assert.equal(f.starts.length, 0);
    assert.ok(!f.workbench.snapshot.workspaces.some(row => row.canSend || row.canQueue));
  });
});

test('signing out offline removes what was saved', macOnly, async t => {
  const f = await offline(t);
  await f.signOut();
  await gone(f);
});

test('a phone taking control removes what was saved', macOnly, async t => {
  const f = await hostWriteFixture(t, 1, { keep: true });
  await until(() => f.calls.length > 0, 'an offer');
  f.takeControlOnPhone();
  await gone(f);
});

test('with keeping off nothing is saved, and reopening offline only reads', macOnly, async t => {
  const f = await offline(t, false);
  assert.equal(await exists(f.keptPath), false);
  await f.restartDesktop();
  await cannotSend(f);
});

test('an agent restarted in between ends sending, and Desktop says so', macOnly, async t => {
  for (const [name, age] of [['just offered', 0], ['offered a while ago', 6 * 60_000]] as const) await t.test(name, async t => {
    const f = await offline(t);
    f.advance(age);
    await f.restartHost();
    await f.restartDesktop();
    await cannotSend(f);
    if (age) await gone(f);
  });
  await t.test('after Desktop reopened', async t => {
    const f = await offline(t);
    await f.restartDesktop();
    await reopened(f, direct);
    await f.restartHost();
    await f.writes.tick();
    assert.equal(f.rowFor(f.workers[0]!).composerNotice, waits);
  });
});
