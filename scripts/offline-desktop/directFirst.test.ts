import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { SAME_HOST_OFFLINE_WRITE_MS } from '../../packages/shared/src/index.js';
import { hostWriteFixture, pause, until } from './hostWriteHarness.js';

const macOnly = { skip: process.platform !== 'darwin' };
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

test('with the relay up, eight worktrees are sent straight to this Mac', macOnly, async t => {
  const f = await hostWriteFixture(t, 8);
  const submit = async (workerId: string, text: string) => {
    const started = performance.now();
    await f.send(workerId, text);
    const accepted = () => f.acceptedAt.get(f.ids.get(text) ?? '');
    await until(() => accepted() !== undefined, `acceptance of ${text}`, 15_000);
    return accepted()! - started;
  };
  const single: number[] = [], burst: number[] = [];
  for (let round = 0; round < 3; round++)
    for (const workerId of f.workers) single.push(await submit(workerId, `One ${round} ${workerId}`));
  for (let round = 0; round < 3; round++)
    burst.push(...await Promise.all(f.workers.map(workerId => submit(workerId, `All ${round} ${workerId}`))));
  await delivered(f, 48);
  assert.deepEqual(f.relayed, []);
  const at = (values: number[], part: number) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * part) - 1]!;
  for (const [label, values] of [['one at a time', single], ['eight at once', burst]] as const)
    t.diagnostic(`relay up, submit to accept, ${label}, ${values.length} sends: p50 ${at(values, 0.5).toFixed(1)} ms, p95 ${at(values, 0.95).toFixed(1)} ms`);
  assert.deepEqual(f.errors, []);
});

test('a relay link that carries nothing does not hold up a send', macOnly, async t => {
  const f = await hostWriteFixture(t);
  f.hooks.silent = true;
  await f.send(f.workers[0]!);
  await delivered(f);
  assert.deepEqual(f.relayed, []);
});

test('after a phone takes control, a Desktop send goes over the relay once and takes control back', macOnly, async t => {
  const f = await hostWriteFixture(t);
  f.takeControlOnPhone();
  await until(() => f.client.presence?.controllerId !== f.client.presence?.deviceId, 'the phone to hold control');
  let attempts = 0;
  f.hooks.send = run => { attempts++; return run(); };
  await f.send(f.workers[0]!);
  await delivered(f);
  assert.equal(attempts, 0, 'nothing was tried directly');
  assert.deepEqual(f.relayed, f.starts);
  assert.equal(f.client.presence?.controllerId, f.client.presence?.deviceId);
  assert.equal(failed(f), false);
});

test('control moving before the agent judges keeps the message and Retry sends it once', macOnly, async t => {
  const f = await hostWriteFixture(t);
  f.hooks.send = run => { f.hooks.send = undefined; f.takeControlOnPhone(); return run(); };
  await f.send(f.workers[0]!);
  await until(() => failed(f), 'the refusal');
  await pause(200);
  assert.equal(f.starts.length, 0);
  assert.deepEqual(f.relayed, []);
  const [kept] = await f.saved();
  assert.match(kept!.error!, /was not sent\. It is saved here\. Retry/);
  await f.workbench.call('retryDelivery', { workspaceId: f.rowFor(f.workers[0]!).id, id: kept!.request.id });
  await delivered(f);
  assert.deepEqual(f.relayed, f.starts);
});

for (const [name, lose] of [
  ['the agent has no socket', async (f: Fixture) => { await f.host.close(); }],
  ['the grant has lapsed', async (f: Fixture) => { f.advance(SAME_HOST_OFFLINE_WRITE_MS); }],
  // What a released agent answers while it has a relay socket, and a draining one too.
  ['the agent will not judge', async (f: Fixture) => { f.forgetHolder(); }],
] as const) {
  test(`when ${name}, the relay takes the message without a wait`, macOnly, async t => {
    const f = await hostWriteFixture(t);
    await lose(f);
    const started = performance.now();
    await f.send(f.workers[0]!);
    await delivered(f);
    assert.ok(f.acceptedAt.get(f.starts[0]!)! - started < 1000, 'far inside the 5 second retry interval');
    assert.deepEqual(f.relayed, f.starts);
  });
}

test('a lost direct reply is settled by the relay receipt, not a second send', macOnly, async t => {
  const f = await hostWriteFixture(t);
  f.hooks.send = async run => { await run(); throw new Error('lost'); };
  await f.send(f.workers[0]!);
  await delivered(f);
  assert.deepEqual(f.relayed, []);
});

test('a direct attempt that hangs moves to the relay, and its late arrival runs nothing twice', macOnly, async t => {
  const f = await hostWriteFixture(t);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let late: Promise<unknown> | undefined;
  f.hooks.send = run => (late = held.then(run)) as ReturnType<typeof run>;
  const started = performance.now();
  await f.send(f.workers[0]!);
  await delivered(f);
  assert.ok(performance.now() - started < 3000);
  assert.deepEqual(f.relayed, f.starts);
  release();
  await late;
  await f.lanes.drain();
  assert.equal(f.starts.length, 1);
  assert.equal(f.accepted(f.starts[0]!), 1);
});

test('a flapping relay neither loses nor repeats messages, and idle costs nothing extra', macOnly, async t => {
  const f = await hostWriteFixture(t, 4);
  let lookups = 0;
  const route = f.writes.route.bind(f.writes);
  f.writes.route = (...args) => { lookups++; return route(...args); };
  let count = 0;
  for (let round = 0; round < 6; round++) {
    const sends = Promise.all(f.workers.map(workerId => f.send(workerId, `Flap ${round} ${workerId}`)));
    // Drop or restore the relay at a different point in each round's sends.
    await pause(round * 7 % 20);
    if (round % 2) await f.relayUp(); else await f.relayDown();
    await sends;
    count += f.workers.length;
    await until(() => f.acceptedAt.size === count, `round ${round}`, 20_000);
  }
  await delivered(f, count);
  assert.equal(f.workers.some(workerId => failed(f, workerId)), false);
  const idle = lookups;
  await pause(500);
  assert.equal(lookups, idle, 'nothing waiting means no local lookups');
});

const image = { name: 'fixture.png', mediaType: 'image/png', dataBase64: 'A'.repeat(400_000) };
const file = { name: 'fixture.txt', mediaType: 'text/plain', dataBase64: 'AA==' };
const tag = { version: 1, conversationId: 'fixture-conversation', messageId: 'fixture-message', kind: 'reply',
  revision: 'a'.repeat(64) };

for (const relay of ['up', 'down'] as const) {
  test(`with the relay ${relay}, images and files go straight to this Mac with the message`, macOnly, async t => {
    const f = await hostWriteFixture(t);
    if (relay === 'down') await f.relayDown();
    await f.workbench.call('send', { workspaceId: f.rowFor(f.workers[0]!).id, text: 'Look', images: [image], files: [file] });
    await delivered(f);
    const run = f.requests.get(f.starts[0]!)!;
    assert.deepEqual(run.images, [image]);
    assert.deepEqual(run.files, [file]);
    assert.deepEqual(f.relayed, []);
  });
}

test('with the relay down, a tagged reply reaches this Mac with its tag', macOnly, async t => {
  const f = await hostWriteFixture(t);
  await f.relayDown();
  await f.workbench.call('send', { workspaceId: f.rowFor(f.workers[0]!).id, text: 'About that', replyTo: tag });
  await delivered(f);
  assert.deepEqual(f.requests.get(f.starts[0]!)!.replyTo, tag);
  assert.deepEqual(f.relayed, []);
});

for (const drop of ['before the send', 'in the middle of the reply'] as const)
test(`a relay that drops ${drop} leaves the reply streaming from this Mac, and nothing is read when idle`, macOnly, async t => {
  const f = await hostWriteFixture(t);
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  f.hooks.execute = async id => {
    f.emit(id, { type: 'delta', text: 'Streaming ' });
    await finished;
    f.emit(id, { type: 'delta', text: 'from this Mac' });
    f.emit(id, { type: 'done', text: 'Streaming from this Mac', sessionId: 'fixture-session' });
  };
  const workerId = f.workers[0]!;
  const shown = (text: string) => f.rowFor(workerId).messages.some(message => message.text.includes(text));
  if (drop === 'before the send') await f.relayDown();
  await f.send(workerId, 'Keep going');
  await until(() => shown('Streaming'), 'the first words', 15_000);
  if (drop !== 'before the send') await f.relayDown();
  assert.equal(shown('from this Mac'), false);
  finish();
  await until(() => shown('Streaming from this Mac'), 'the whole reply', 15_000);
  assert.deepEqual(f.relayed, []);
  assert.equal(f.starts.length, 1);
  await pause(300);
  const reads = f.outputReads();
  assert.ok(reads > 0);
  await pause(2500);
  assert.equal(f.outputReads(), reads, 'a finished turn is not followed');
  assert.deepEqual(f.errors, []);
});

test('with the relay down, approvals, steering, queue actions and Stop reach this Mac', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const workerId = f.workers[0]!;
  const decisions: boolean[] = [];
  f.hooks.execute = async id => {
    const stop = new AbortController();
    f.inFlight.set(id, stop);
    decisions.push(await f.controls.request(id, { toolName: 'Bash', toolInput: { command: 'ls' }, cwd: '.' },
      stop.signal, frame => f.emit(id, frame as Record<string, unknown>), null));
    await new Promise<void>(resolve => stop.signal.aborted ? resolve() : stop.signal.addEventListener('abort', () => resolve()));
    f.emit(id, { type: 'cancelled' });
  };
  const row = () => f.rowFor(workerId);
  const call = (method: string, args: Record<string, unknown> = {}) =>
    f.workbench.call(method as never, { workspaceId: row().id, ...args });

  await f.relayDown();
  await f.send(workerId, 'Run it');
  await until(() => f.workbench.snapshot.approvals.length === 1, 'the approval', 15_000);
  assert.equal(row().canStopHere, true);
  await call('approve', { approvalId: f.workbench.snapshot.approvals[0]!.id, allow: true });
  await until(() => !f.workbench.snapshot.approvals.length, 'the answered approval to leave', 15_000);
  assert.deepEqual(decisions, [true]);

  await call('steer', { text: 'Also check the tests' });
  assert.deepEqual(f.steered, ['Also check the tests']);

  await f.send(workerId, 'A follow-up');
  await until(() => row().queue.some(item => item.text === 'A follow-up' && !item.pending), 'the queued follow-up', 15_000);
  await call('setQueuePaused', { paused: true });
  await until(() => row().queue.some(item => item.text === 'A follow-up') && row().queuePaused, 'the paused queue', 15_000);
  await call('dropQueued', { promptId: row().queue.find(item => item.text === 'A follow-up')!.id });
  await until(() => !row().queue.some(item => item.text === 'A follow-up'), 'the follow-up to be removed', 15_000);

  await call('stop');
  await until(() => !row().hasActiveTurn, 'the stopped turn', 15_000);
  assert.equal(f.starts.length, 1);
  assert.deepEqual(f.relayed, []);
  assert.deepEqual(f.errors, []);
});

test('an action on a turn outside the granted worktree does nothing', macOnly, async t => {
  const f = await hostWriteFixture(t, 2);
  await f.send(f.workers[0]!);
  await delivered(f);
  const writes = await f.writes.route({ repoId: f.repoId, workerId: f.workers[1]! });
  const answer = await writes!.act({ id: '01900000-0000-7000-8000-000000000009', kind: 'cancel', targetId: f.starts[0]! } as never);
  assert.ok(typeof answer === 'object');
  assert.equal(answer.accepted, false);
});

test('a Desktop restart while the agent is answering runs the message once', macOnly, async t => {
  const f = await hostWriteFixture(t);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  // The agent accepts it, and Desktop is gone before the answer arrives.
  f.hooks.send = run => { f.hooks.send = undefined; return run().then(async reply => { await held; return reply; }) as ReturnType<typeof run>; };
  // With the relay down nothing else can tell Desktop it arrived.
  await f.relayDown();
  await f.send(f.workers[0]!);
  await until(() => f.starts.length === 1, 'the agent to take it');
  assert.equal((await f.saved()).length, 1);
  await f.restartDesktop();
  release();
  await f.relayUp();
  await until(() => f.acceptedAt.size === 1, 'the restarted Desktop to confirm it', 15_000);
  await f.lanes.drain();
  await pause(200);
  assert.equal(f.starts.length, 1);
  assert.equal(f.accepted(f.starts[0]!), 1);
  assert.deepEqual(await f.saved(), []);
});

test('another account on this Desktop sends nothing of the first, and the first gets it back', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const target = { repoId: f.repoId, workerId: f.workers[0]! };
  await f.relayDown();
  // The message never reaches the agent, so it stays saved.
  let attempts = 0;
  f.hooks.send = async () => { attempts++; throw new Error('lost'); };
  await f.send(f.workers[0]!);
  await until(() => attempts > 0, 'a direct attempt');
  assert.ok(await f.writes.route(target), 'the first account has a direct route');
  await f.switchAccount(true);
  await pause(100);
  const tried = attempts;
  assert.equal(await f.writes.route(target), undefined);
  await pause(300);
  assert.equal(attempts, tried, 'nothing more was tried');
  assert.equal(f.starts.length, 0);
  assert.equal((await f.saved()).length, 1, 'it stays with the account that wrote it');
  f.hooks.send = undefined;
  await f.switchAccount(false);
  await f.relayUp();
  await delivered(f);
});
