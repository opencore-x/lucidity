import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { SAME_HOST_OFFLINE_WRITE_MS } from '../../packages/shared/src/index.js';
import { hostWriteFixture, pause, until } from './hostWriteHarness.js';
import { attempted } from './no-network.mjs';

const macOnly = { skip: process.platform !== 'darwin' };

test('with the relay down, eight worktrees are each accepted and started once from this Mac', macOnly, async t => {
  const f = await hostWriteFixture(t, 8);
  await f.relayDown();
  const submit = async (workerId: string, text: string) => {
    const started = performance.now();
    await f.send(workerId, text);
    const accepted = () => f.acceptedAt.get(f.ids.get(text) ?? '');
    await until(() => accepted() !== undefined, `acceptance of ${text}`);
    return accepted()! - started;
  };
  const single: number[] = [], burst: number[] = [];
  for (let round = 0; round < 3; round++)
    for (const workerId of f.workers) single.push(await submit(workerId, `One ${round} ${workerId}`));
  for (let round = 0; round < 3; round++)
    burst.push(...await Promise.all(f.workers.map(workerId => submit(workerId, `All ${round} ${workerId}`))));
  await until(() => f.starts.length === 48, 'every turn to start');
  await f.lanes.drain();
  assert.equal(f.starts.length, 48);
  assert.equal(new Set(f.starts).size, 48);
  for (const id of f.starts) assert.equal(f.accepted(id), 1);
  assert.deepEqual(await f.saved(), []);
  assert.deepEqual(f.relayed, []);
  const at = (values: number[], part: number) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * part) - 1]!;
  for (const [label, values] of [['one at a time', single], ['eight at once', burst]] as const)
    t.diagnostic(`submit to accept, ${label}, ${values.length} sends: p50 ${at(values, 0.5).toFixed(1)} ms, p95 ${at(values, 0.95).toFixed(1)} ms`);
  // Loose bounds, so a busy machine does not fail the run. The diagnostics carry the real numbers.
  assert.ok(at(single, 0.95) < 1000 && at(burst, 0.95) < 2000, 'submit to accept is far over the 250 ms goal');

  // The relay returns: the daemon's record is the only one, and each message shows once.
  await f.relayUp();
  await until(() => f.workers.every(workerId => f.rowFor(workerId).messages.filter(m => m.role === 'assistant').length === 6),
    'the replies to arrive');
  for (const workerId of f.workers) {
    const mine = f.rowFor(workerId).messages.filter(message => message.role === 'user').map(message => message.text);
    assert.equal(mine.length, 6);
    assert.equal(new Set(mine).size, 6);
  }
  assert.equal(f.starts.length, 48);
  assert.deepEqual(f.relayed, []);
  assert.deepEqual(f.errors, []);
  assert.equal([...attempted.values()].reduce((sum, value) => sum + value, 0), 0);
});

for (const [name, lose] of [
  ['the acknowledgement is lost after admission', async (run: () => Promise<unknown>) => { await run(); throw new Error('lost'); }],
  ['the request never reaches the gate', async () => { throw new Error('lost'); }],
] as const) {
  test(`when ${name}, the receipt is checked and the message starts once`, macOnly, async t => {
    const f = await hostWriteFixture(t);
    await f.relayDown();
    let sends = 0;
    f.hooks.send = async run => {
      if (++sends === 1) await lose(run as () => Promise<unknown>);
      return run();
    };
    await f.send(f.workers[0]!);
    await until(() => f.acceptedAt.size === 1, 'acceptance');
    await f.lanes.drain();
    const committedFirst = name.startsWith('the acknowledgement');
    assert.equal(sends, committedFirst ? 1 : 2, 'a committed message is never sent again');
    assert.equal(f.starts.length, 1);
    assert.equal(f.accepted(f.starts[0]!), 1);
    await f.relayUp();
    await pause(100);
    assert.deepEqual(f.relayed, []);
    assert.equal(f.starts.length, 1);
  });
}

test('a lost acknowledgement is settled by the relay receipt, not a second send', macOnly, async t => {
  const f = await hostWriteFixture(t);
  await f.relayDown();
  f.hooks.send = async run => { await run(); await f.relayUp(); throw new Error('lost'); };
  await f.send(f.workers[0]!);
  await until(() => f.acceptedAt.size === 1, 'acceptance');
  await f.lanes.drain();
  await pause(100);
  assert.equal(f.starts.length, 1);
  assert.deepEqual(f.relayed, []);
});

test('a relay that returns before admission takes the message itself, once', macOnly, async t => {
  const f = await hostWriteFixture(t);
  await f.relayDown();
  f.hooks.send = async run => { f.hooks.send = undefined; await f.relayUp(); return run(); };
  await f.send(f.workers[0]!);
  await until(() => f.acceptedAt.size === 1, 'acceptance');
  await f.lanes.drain();
  await pause(100);
  assert.equal(f.starts.length, 1);
  assert.equal(f.accepted(f.starts[0]!), 1);
  assert.deepEqual(f.relayed, f.starts);
});

test('a phone that held control when the daemon dropped keeps it, and a returned tenure needs a new grant', macOnly, async t => {
  const f = await hostWriteFixture(t);
  const target = { repoId: f.repoId, workerId: f.workers[0]! };
  // Desktop loses the relay first, so only the daemon learns that the phone took over.
  f.desktopDown();
  await until(() => !f.client.connected, 'Desktop to drop');
  f.takeControlOnPhone();
  f.daemonDown();
  assert.equal(await f.writes.route(target), undefined);
  await f.send(f.workers[0]!);
  await pause(150);
  assert.equal(f.starts.length, 0);
  const [waiting] = await f.saved();
  assert.ok(waiting && !waiting.error && 'unsent' in waiting && waiting.unsent, 'the message waits, unsent and unrefused');

  // Control comes back to Desktop while connected, then the relay drops before any new offer.
  await f.relayUp();
  await until(() => f.acceptedAt.size === 1, 'the waiting message to use the relay');
  f.takeControlOnPhone();
  f.takeControlOnDesktop();
  await until(() => f.client.presence?.controllerId === f.client.presence?.deviceId, 'Desktop to hold control');
  f.daemonDown(); f.desktopDown();
  assert.equal(await f.writes.route(target), undefined, 'the earlier grant belongs to an earlier tenure');
});

test('when only Desktop loses the relay, it keeps control and sends from this Mac', macOnly, async t => {
  const f = await hostWriteFixture(t);
  f.desktopLost();
  await until(() => !f.client.connected, 'Desktop to drop');
  await f.send(f.workers[0]!);
  await until(() => f.acceptedAt.size === 1, 'acceptance from this Mac', 15_000);
  assert.deepEqual(f.relayed, []);
  f.takeControlOnPhone();
  assert.equal(await f.writes.route({ repoId: f.repoId, workerId: f.workers[0]! }), undefined, 'a phone takes it away');
});

for (const [name, revoke] of [
  ['sign-out', (f: Fixture) => f.signOut()],
  ['unpairing', async (f: Fixture) => { (await import('node:fs')).rmSync(`${f.root}/config.json`); }],
  ['re-pairing', async (f: Fixture) => { (await import('node:fs')).writeFileSync(`${f.root}/computer-id`, 'another-mac'); }],
  ['a daemon restart', (f: Fixture) => f.restartHost()],
  ['a daemon update', (f: Fixture) => f.restartHost({ ...f.installed, version: '0.19.0' })],
  ['a daemon draining for an update', async (f: Fixture) => { void f.admission.pause(); }],
  ['an expired grant', async (f: Fixture) => { f.advance(SAME_HOST_OFFLINE_WRITE_MS); }],
  ['a relay that refuses the computer', async (f: Fixture) => { f.host.relayDenied(); }],
] as const) {
  test(`${name} stops same-Mac sends at once and keeps the message`, macOnly, async t => {
    const f = await hostWriteFixture(t);
    const target = { repoId: f.repoId, workerId: f.workers[0]! };
    await f.relayDown();
    const before = await f.writes.route(target);
    assert.ok(before, 'the grant works before the change');
    await revoke(f);
    const frozen = { scope: before.scope, id: '01900000-0000-7000-a000-000000000001', ...target, revision: '0',
      body: '{}', digest: '0'.repeat(64) };
    // A route taken before the change can no longer send.
    assert.notEqual((await before.send(frozen)).state, 'receipt');
    assert.equal(await f.writes.route(target), undefined);
    if (name !== 'sign-out') {
      await f.send(f.workers[0]!);
      await pause(100);
      const [waiting] = await f.saved();
      assert.ok(waiting && !waiting.error, 'the message stays saved for the relay');
    }
    await f.lanes.drain();
    assert.equal(f.starts.length, 0);
    assert.deepEqual(f.relayed, []);
  });
}

test('a refusal is final and never moves to the relay', macOnly, async t => {
  const f = await hostWriteFixture(t);
  await f.relayDown();
  // Authority ends after Desktop chose the route and before the gate judges the message.
  f.hooks.send = async run => { f.advance(SAME_HOST_OFFLINE_WRITE_MS); return run(); };
  await f.send(f.workers[0]!);
  await until(() => {
    const row = f.rowFor(f.workers[0]!);
    return [...row.messages, ...row.queue].some(message => message.delivery?.retryable);
  }, 'the refusal');
  await f.relayUp();
  await pause(200);
  assert.equal(f.starts.length, 0);
  assert.deepEqual(f.relayed, []);
  const [refused] = await f.saved();
  assert.ok(refused?.error, 'the refusal is saved');
});

type Fixture = Awaited<ReturnType<typeof hostWriteFixture>>;
