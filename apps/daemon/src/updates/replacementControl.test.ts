import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { privateControlFixture } from './__fixtures__/privateControlDirectory.js';
import { publishHandoverControl } from './handoverDiscovery.js';
import { openReplacementHelper } from './replacementHelper.js';
import { controlledReplacement, type ReplacementOperations } from './replacementControl.js';

const supported = process.platform === 'darwin' || process.platform === 'win32';
for (const rollback of [false, true]) test(`authenticated helper ${rollback ? 'rollback' : 'replacement'} verifies each new supervisor before resuming`, { skip: !supported, timeout: 60_000 }, async t => {
  const { directory } = await privateControlFixture(t);
  const intent = { id: randomUUID(), installation: 'fixture', requestHash: 'a'.repeat(64) };
  let running: 'previous' | 'candidate' | 'absent' = 'previous', definition = 'previous', owner: string | undefined;
  let publisher: Awaited<ReturnType<typeof publishHandoverControl>> | undefined;
  const calls: string[] = [];
  async function publish() {
    publisher = await publishHandoverControl(directory, {
      async prepareHandover(id) { if (owner && owner !== id) throw Error('foreign owner'); owner = id; calls.push(`drain:${running}`); },
      async cancelHandover(id) { assert.equal(owner, id); owner = undefined; calls.push(`resume:${running}`); },
    });
  }
  const native: ReplacementOperations = {
    async inspect() { return running; },
    async assertStopped() { assert.equal(running, 'absent'); calls.push('prove-stopped'); },
    async detach(expected) { assert.equal(running, expected); assert.equal(owner, intent.id); await publisher!.close(); publisher = undefined; running = 'absent'; },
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
