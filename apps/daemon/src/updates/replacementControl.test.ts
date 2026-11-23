import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { privateControlFixture } from './__fixtures__/privateControlDirectory.js';
import { publishHandoverControl } from './handoverDiscovery.js';
import { openReplacementHelper } from './replacementHelper.js';
import { controlledReplacement, type ReplacementOperations } from './replacementControl.js';
import { createHandoverShutdown } from './handoverShutdown.js';

const supported = process.platform === 'darwin' || process.platform === 'win32';
for (const rollback of [false, true]) test(`authenticated helper ${rollback ? 'rollback' : 'replacement'} verifies each new supervisor before resuming`, { skip: !supported, timeout: 60_000 }, async t => {
  const { directory } = await privateControlFixture(t);
  const intent = { id: randomUUID(), installation: 'fixture', requestHash: 'a'.repeat(64) };
  let running: 'previous' | 'candidate' | 'absent' = 'previous', definition = 'previous', owner: string | undefined;
  let publisher: Awaited<ReturnType<typeof publishHandoverControl>> | undefined;
  let active = true;
  const calls: string[] = [];
  async function publish() {
    active = true;
    publisher = await publishHandoverControl(directory, createHandoverShutdown({
      async prepareHandover(id) { if (owner && owner !== id) throw Error('foreign owner'); owner = id; calls.push(`drain:${running}`); },
      async cancelHandover(id) { assert.equal(owner, id); owner = undefined; calls.push(`resume:${running}`); },
    }, async () => { await publisher!.close(); publisher = undefined; active = false; calls.push('shutdown'); }, () => {}));
  }
  const native: ReplacementOperations = {
    async inspect() { return running; },
    async assertStopped() { assert.equal(active, false); calls.push('prove-stopped'); },
    async detach(expected) { assert.equal(active, false); assert.equal(running, expected); assert.equal(owner, intent.id); running = 'absent'; },
    async start(expected) { assert.equal(running, 'absent'); assert.equal(definition, expected); running = expected; await publish(); },
    async replace() { assert.equal(running, 'absent'); definition = 'candidate'; },
    async restore() { assert.equal(running, 'absent'); definition = 'previous'; },
  };
  const helper = await openReplacementHelper(directory, intent);
  try {
    await publish();
    const control = controlledReplacement(directory, native);
    if (rollback) {
      await assert.rejects(helper.run({ ...control.forward, verify: async () => { throw Error('candidate rejected'); } }), /rejected/);
      await helper.rollback(control.rollback);
    } else await helper.run(control.forward);
    assert.equal(helper.read().phase, rollback ? 'rolled_back' : 'complete');
    assert.equal(running, rollback ? 'previous' : 'candidate'); assert.equal(owner, undefined);
    assert.equal(calls.filter(call => call.startsWith('resume')).length, 1);
    assert.equal(calls.at(-1), `resume:${running}`);
  } finally { await publisher?.close(); await helper.close(); }
});

test('missing control, foreign service and held process ownership never authorize detach or replacement', { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t);
  const calls: string[] = [];
  const native: ReplacementOperations = {
    async inspect() { return 'previous'; }, async assertStopped() { throw Error('daemon still owns state'); },
    async detach() { calls.push('detach'); }, async start() { calls.push('start'); },
    async replace() { calls.push('replace'); }, async restore() { calls.push('restore'); },
  };
  const control = controlledReplacement(directory, native, 20);
  await assert.rejects(control.forward.detach(randomUUID()));
  await assert.rejects(control.forward.replace(), /absent/);
  native.inspect = async () => 'absent';
  await assert.rejects(control.forward.replace(), /still owns/);
  await assert.rejects(control.rollback.restore(), /still owns/);
  await assert.rejects(control.forward.start(), /still owns/);
  native.inspect = async () => { throw Error('foreign registered task'); };
  await assert.rejects(control.forward.detach(randomUUID()), /foreign/);
  assert.deepEqual(calls, []);
});

for (const unsupported of [false, true]) test(`detach refuses ${unsupported ? 'unsupported shutdown' : 'accepted shutdown without exit proof'}`, { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t);
  let detached = false;
  const prepared = Promise.resolve();
  const publisher = await publishHandoverControl(directory, {
    prepareHandover: () => prepared, async cancelHandover() {},
    ...(unsupported ? {} : { prepareShutdown: () => Promise.resolve(), commitShutdown() {} }),
  });
  const native: ReplacementOperations = {
    async inspect() { return 'previous'; }, async assertStopped() { throw Error('launcher still alive'); },
    async detach() { detached = true; }, async start() {}, async replace() {}, async restore() {},
  };
  try {
    await assert.rejects(controlledReplacement(directory, native, 40).forward.detach(randomUUID()), /could not be proved/);
    assert.equal(detached, false);
  } finally { await publisher.close(); }
});

test('restart after supervisor exit uses live ownership proof without stale discovery and retries lost detach replies', { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t);
  let registered: 'previous' | 'absent' = 'previous', proofs = 0, detaches = 0;
  const native: ReplacementOperations = {
    async inspect() { return registered; }, async assertStopped() { proofs++; },
    async detach(expected) { assert.equal(expected, 'previous'); detaches++; registered = 'absent'; throw Error('lost detach reply'); },
    async start() {}, async replace() {}, async restore() {},
  };
  const id = randomUUID();
  await assert.rejects(controlledReplacement(directory, native).forward.detach(id), /lost detach/);
  await controlledReplacement(directory, native).forward.detach(id);
  assert.equal(detaches, 1); assert.equal(proofs, 2);
});

test('changed registration after exit proof cannot authorize unregistering a different service', { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t);
  let inspected = 0, detached = false;
  const native: ReplacementOperations = {
    async inspect() { return ++inspected === 1 ? 'previous' : 'candidate'; }, async assertStopped() {},
    async detach() { detached = true; }, async start() {}, async replace() {}, async restore() {},
  };
  await assert.rejects(controlledReplacement(directory, native).rollback.detach(randomUUID()), /identity changed/);
  assert.equal(detached, false);
});

for (const rollback of [false, true]) test(`retry launches a registered but unstarted ${rollback ? 'previous' : 'candidate'} service`, async () => {
  const expected = rollback ? 'previous' : 'candidate';
  let registered: 'previous' | 'candidate' | 'absent' = 'absent', launched = false, attempts = 0;
  const native: ReplacementOperations = {
    async inspect() { return registered; }, async assertStopped() { assert.equal(launched, false); },
    async detach() {}, async replace() {}, async restore() {},
    async start(version) {
      assert.equal(version, expected);
      registered = version;
      if (++attempts === 1) throw Error('interrupted after registration');
      launched = true;
    },
  };
  const control = controlledReplacement('unused', native);
  const start = rollback ? control.rollback.startPrevious : control.forward.start;
  await assert.rejects(start(), /interrupted/);
  await start();
  assert.equal(launched, true);
  assert.equal(attempts, 2);
  native.inspect = async () => rollback ? 'candidate' : 'previous';
  await assert.rejects(start(), /identity changed/);
  assert.equal(attempts, 2);
});
