import assert from 'node:assert/strict';
import test from 'node:test';
import { freezeSameMacSend, HostWriteSendSchema, SAME_HOST_OFFLINE_WRITE_MS } from '../../packages/shared/src/index.js';
import { hash, hostWriteFixture, pause, until } from './hostWriteHarness.js';

const macOnly = { skip: process.platform !== 'darwin' };
type Fixture = Awaited<ReturnType<typeof hostWriteFixture>>;
const fixture = (t: Parameters<typeof hostWriteFixture>[0], options: Parameters<typeof hostWriteFixture>[2] = {}) =>
  hostWriteFixture(t, 1, { main: true, ...options });

const problem = (f: Fixture) => {
  const row = f.mainRow();
  return [...row.messages, ...row.queue].map(message => message.delivery).find(delivery => delivery?.retryable);
};
const delivered = async (f: Fixture, count = 1) => {
  await until(() => f.acceptedAt.size === count, 'acceptance', 15_000);
  await f.lanes.drain();
  await pause(100);
  assert.equal(f.starts.length, count);
  assert.equal(new Set(f.starts).size, count);
  for (const id of f.starts) assert.equal(f.accepted(id), 1);
  assert.deepEqual(await f.saved(), []);
};
const ranInMain = (f: Fixture, id: string) => {
  assert.equal(f.requests.get(id)!.mode, 'in-place');
  assert.equal(f.requests.get(id)!.workerId, undefined);
};

for (const relay of ['up', 'down'] as const)
  test(`with the relay ${relay}, a message to Main goes straight to this Mac once`, macOnly, async t => {
    const f = await fixture(t);
    f.hooks.execute = async id => f.emit(id, { type: 'done', text: 'Fixture reply', sessionId: 'fixture-session' });
    if (relay === 'down') await f.relayDown();
    await f.sendMain();
    await delivered(f);
    ranInMain(f, f.starts[0]!);
    assert.deepEqual(f.relayed, []);
    await until(() => f.mainRow().messages.some(message => message.text === 'Fixture reply'), 'the reply', 15_000);
    assert.deepEqual(f.errors, []);
  });

test('with the relay down, approvals, steering, queue actions and Stop reach Main', macOnly, async t => {
  const f = await fixture(t);
  const decisions: boolean[] = [];
  f.hooks.execute = async id => {
    const stop = new AbortController();
    f.inFlight.set(id, stop);
    f.emit(id, { type: 'delta', text: 'Working in Main' });
    decisions.push(await f.controls.request(id, { id, toolName: 'Bash', toolInput: { command: 'ls' }, cwd: '.' },
      stop.signal, frame => f.emit(id, frame as Record<string, unknown>), null));
    await new Promise<void>(resolve => stop.signal.aborted ? resolve() : stop.signal.addEventListener('abort', () => resolve()));
    f.emit(id, { type: 'cancelled' });
  };
  const call = (method: string, args: Record<string, unknown> = {}) =>
    f.workbench.call(method as never, { workspaceId: f.mainRow().id, ...args });

  await f.relayDown();
  await f.sendMain('Run it');
  await until(() => f.workbench.snapshot.approvals.length === 1, 'the approval', 15_000);
  assert.equal(f.mainRow().canStopHere, true);
  assert.ok(f.mainRow().messages.some(message => message.text.includes('Working in Main')), 'output streams from this Mac');
  await call('approve', { approvalId: f.workbench.snapshot.approvals[0]!.id, allow: true });
  await until(() => !f.workbench.snapshot.approvals.length, 'the answered approval to leave', 15_000);
  assert.deepEqual(decisions, [true]);

  await call('steer', { text: 'Also check the tests' });
  assert.deepEqual(f.steered, ['Also check the tests']);

  await f.sendMain('A follow-up');
  await until(() => f.mainRow().queue.some(item => item.text === 'A follow-up' && !item.pending), 'the queued follow-up', 15_000);
  await call('setQueuePaused', { paused: true });
  await until(() => f.mainRow().queue.some(item => item.text === 'A follow-up') && f.mainRow().queuePaused, 'the paused queue', 15_000);
  await call('dropQueued', { promptId: f.mainRow().queue.find(item => item.text === 'A follow-up')!.id });
  await until(() => !f.mainRow().queue.some(item => item.text === 'A follow-up'), 'the follow-up to be removed', 15_000);

  await call('stop');
  await until(() => !f.mainRow().hasActiveTurn, 'the stopped turn', 15_000);
  assert.equal(f.starts.length, 1);
  assert.deepEqual(f.relayed, []);
  assert.deepEqual(f.errors, []);
});

test('a worktree grant cannot act on a Main turn, or the reverse', macOnly, async t => {
  const f = await fixture(t);
  await f.sendMain();
  await delivered(f);
  const worktree = await f.writes.route({ repoId: f.repoId, workerId: f.workers[0]! });
  const answer = await worktree!.act({ id: '01900000-0000-7000-8000-000000000009', kind: 'cancel', targetId: f.starts[0]! } as never);
  assert.ok(typeof answer === 'object');
  assert.equal(answer.accepted, false);
  assert.deepEqual(await worktree!.output([{ id: f.starts[0]!, after: 0 }]), []);
  const main = await f.writes.route({ repoId: f.repoId });
  assert.ok((await main!.output([{ id: f.starts[0]!, after: 0 }]))!.length);
  await f.send(f.workers[0]!);
  await delivered(f, 2);
  const workerId = f.starts[1]!;
  const reverse = await main!.act({ id: '01900000-0000-7000-8000-000000000010', kind: 'cancel', targetId: workerId } as never);
  assert.ok(typeof reverse === 'object');
  assert.equal(reverse.accepted, false);
  assert.deepEqual(await main!.output([{ id: workerId, after: 0 }]), []);
  assert.equal(await f.writes.route({ repoId: 'fixture/other' }), undefined);
});

for (const relay of ['returns', 'stays down'] as const) {
  test(`a lost Main acknowledgement settles once when the relay ${relay}`, macOnly, async t => {
    const f = await fixture(t);
    await f.relayDown();
    let attempts = 0;
    f.hooks.send = async run => {
      attempts++;
      await run();
      if (relay === 'returns') await f.relayUp();
      throw new Error('Fixture acknowledgement lost');
    };
    await f.sendMain();
    await delivered(f);
    ranInMain(f, f.starts[0]!);
    assert.equal(attempts, 1);
    assert.deepEqual(f.relayed, []);
  });
}

test('with an expired same-Mac grant, Main waits for the relay', macOnly, async t => {
  const f = await fixture(t);
  const target = { repoId: f.repoId };
  await f.relayDown();
  assert.ok(await f.writes.route(target));
  f.advance(SAME_HOST_OFFLINE_WRITE_MS);
  assert.equal(await f.writes.route(target), undefined);
  await f.sendMain();
  assert.equal((await f.saved()).length, 1);
  assert.deepEqual(f.starts, []);
  assert.deepEqual(f.relayed, []);
});

for (const relay of ['up', 'down'] as const)
  test(`Main cleared before the message arrives, relay ${relay}, says the conversation changed`, macOnly, async t => {
    const f = await fixture(t);
    if (relay === 'down') await f.relayDown();
    // Cleared after Desktop last heard from the computer, and before the message is judged.
    f.hooks.send = async run => { f.hooks.send = undefined; await f.clearMain(); return run(); };
    await f.sendMain();
    await until(() => !!problem(f), 'the message');
    await pause(200);
    const [kept] = await f.saved();
    assert.equal(kept!.error, 'This conversation changed before the message arrived. Open the current conversation to continue.');
    assert.equal(f.starts.length, 0);
    assert.deepEqual(f.relayed, []);
  });

test('with coding in Main switched off, Main waits and worktrees still send', macOnly, async t => {
  const f = await fixture(t);
  await f.relayDown();
  f.machine.allowInPlace = false;
  await f.sendMain('Waits');
  await pause(500);
  assert.equal(f.starts.length, 0);
  assert.equal(problem(f), undefined);
  assert.equal((await f.saved()).length, 1);
  await f.send(f.workers[0]!, 'Still goes');
  await until(() => f.starts.length === 1, 'the worktree message');
  f.machine.allowInPlace = true;
  await delivered(f, 2);
  ranInMain(f, f.starts[1]!);
});

test('turning off coding in Main while an attachment is read prevents admission', macOnly, async t => {
  const f = await fixture(t);
  const target = { repoId: f.repoId };
  const route = await f.writes.route(target);
  assert.ok(route);
  const message = freezeSameMacSend(route.scope, {
    id: '01900000-0000-7000-a000-000000000001', kind: 'code', ...target, mode: 'in-place',
    prompt: 'Fixture message', senderKind: 'human', queue: true, stream: true,
    expectedConversationRevision: f.mainRevision(), uploadedFiles: ['01900000-0000-7000-b000-000000000001'],
  }, hash);
  let released = false;
  f.hooks.uploads = () => {
    f.machine.allowInPlace = false;
    return { release: async () => { released = true; } };
  };
  assert.equal((await route.send(message)).state, 'unavailable');
  assert.equal(released, true);
  assert.equal(f.logs.runtime.command(message.id), undefined);
});

for (const older of ['computer', 'service'] as const)
  test(`with an older ${older}, Main stays on the relay and worktrees still go direct`, macOnly, async t => {
    const f = await fixture(t, { older });
    assert.ok(f.offered.length);
    if (older === 'computer') assert.ok(f.offered.every(offer => !('checkouts' in offer)));
    else {
      assert.deepEqual(f.offered[0]?.checkouts, [f.repoId]);
      assert.ok(f.offered.some(offer => !('checkouts' in offer)));
    }
    assert.equal(await f.writes.route({ repoId: f.repoId }), undefined);
    await f.send(f.workers[0]!, 'To the worktree');
    await delivered(f);
    assert.deepEqual(f.relayed, []);
    await f.sendMain('To Main');
    await delivered(f, 2);
    assert.deepEqual(f.relayed, [f.starts[1]]);
  });

test('reopened with no relay and no worktrees, Desktop sends to Main once', macOnly, async t => {
  const f = await hostWriteFixture(t, 0, { main: true, keep: true });
  assert.deepEqual(f.offered[0]?.worktrees, []);
  assert.deepEqual(f.offered[0]?.checkouts, [f.repoId]);
  await f.relayDown();
  await f.restartDesktop();
  await until(() => !!f.mainRow(), 'the offline list');
  await f.workbench.call('activate', { workspaceId: f.mainRow().id });
  await until(() => f.mainRow().canQueue === true, 'Main to accept messages', 15_000);
  assert.equal(f.mainRow().composerNotice, 'Offline. Messages go straight to this Mac.');
  await f.sendMain();
  await delivered(f);
  ranInMain(f, f.starts[0]!);
  assert.deepEqual(f.relayed, []);
});

test('a Wi-Fi grant and message shape never reach Main', macOnly, async t => {
  const f = await fixture(t);
  const grant = { accountId: 'a', computerId: 'c', deviceId: 'd', protocol: 1, version: '1', pairingGeneration: 'p',
    controllerGeneration: f.door.holder()!.generation, expiresAt: f.now() + 60_000,
    worktrees: [{ repoId: f.repoId, workerId: f.workers[0]! }] };
  const held = f.door.holder()!;
  const lan = { ...grant, accountId: held.accountId, deviceId: held.deviceId };
  assert.equal(f.door.access(lan, { repoId: f.repoId, workerId: f.workers[0]! }), 'allowed');
  assert.equal(f.door.access(lan, { repoId: f.repoId }), 'refused');
  assert.equal(HostWriteSendSchema.safeParse({ id: '01900000-0000-7000-8000-000000000009', repoId: f.repoId,
    revision: '0', body: '{}', digest: '0'.repeat(64) }).success, false);
});

test('after a phone takes control, Main follows the same rule as a worktree', macOnly, async t => {
  const f = await fixture(t);
  f.takeControlOnPhone();
  await until(() => f.client.presence?.controllerId !== f.client.presence?.deviceId, 'the phone to hold control');
  assert.equal(f.door.access(undefined, { repoId: f.repoId }), 'refused');
  let attempts = 0;
  f.hooks.send = run => { attempts++; return run(); };
  await f.sendMain();
  await delivered(f);
  assert.equal(attempts, 0, 'nothing was tried directly');
  assert.deepEqual(f.relayed, f.starts);
});
