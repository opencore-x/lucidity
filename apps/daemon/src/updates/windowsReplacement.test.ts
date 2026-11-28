import test from 'node:test';
import assert from 'node:assert/strict';
import { windowsReplacementOperations } from './windowsReplacement.js';
import type { windowsTaskRegistration, WindowsTaskState } from './windowsTaskRegistration.js';

function fixture() {
  let state: WindowsTaskState = { version: 'absent', running: false };
  let held = false, blocked = false, prepared: 'previous' | 'candidate' = 'candidate', launches = 0;
  const options = {
    sid: 'S-1-5-21-1-2-3-1001', name: 'Lucidity-Updater-S-1-5-21-1-2-3-1001', systemRoot: 'C:\\Windows', previous: 'old', candidate: 'new',
    async withStoppedOwnership<T>(operation: () => Promise<T>) {
      assert.equal(held, false, 'ownership must not be acquired recursively');
      if (blocked) throw Error('process ownership held');
      held = true; try { return await operation(); } finally { held = false; }
    },
    async assertPrepared(version: 'previous' | 'candidate') { assert.equal(version, prepared, 'prepared receipt changed'); },
    async replace() { prepared = 'candidate'; }, async restore() { prepared = 'previous'; },
  };
  const createTask: typeof windowsTaskRegistration = input => ({
    inspect: async () => ({ ...state }),
    register: version => input.withStoppedOwnership(async () => {
      assert.equal(held, true);
      assert.ok(state.version === 'absent' || state.version === version);
      state = { version, running: false }; return state;
    }),
    detach: version => input.withStoppedOwnership(async () => {
      assert.equal(held, true); assert.equal(state.version, version); assert.equal(state.running, false);
      state = { version: 'absent', running: false }; return state;
    }),
    start: async version => {
      assert.equal(held, false, 'launch must release ownership so the supervisor can acquire it');
      assert.equal(state.version, version);
      if (!state.running) launches++;
      state.running = true; return state;
    },
  });
  return { operations: windowsReplacementOperations(options, createTask), options,
    setState(value: WindowsTaskState) { state = value; }, block() { blocked = true; },
    launches: () => launches };
}

test('Windows helper guards registration, releases ownership for launch and reconciles running retries', async () => {
  const f = fixture();
  await f.operations.start('candidate'); await f.operations.start('candidate');
  assert.equal(f.launches(), 1);
  await assert.rejects(f.operations.assertStopped(), /still running/);
  await assert.rejects(f.operations.detach('candidate'));
  await assert.rejects(f.operations.replace(), /absent/);
  f.setState({ version: 'candidate', running: false });
  await f.operations.detach('candidate');
  await f.operations.restore(); await f.operations.start('previous');
  assert.equal(f.launches(), 2);
});

test('Windows helper rejects held ownership, changed receipts and foreign registrations before launch', async () => {
  const f = fixture(); f.block();
  await assert.rejects(f.operations.start('candidate'), /ownership held/);
  f.setState({ version: 'candidate', running: false });
  await assert.rejects(f.operations.start('candidate'), /ownership held/);
  f.setState({ version: 'absent', running: false });
  await assert.rejects(f.operations.replace(), /ownership held/);
  const g = fixture();
  await assert.rejects(g.operations.start('previous'), /receipt changed/);
  g.setState({ version: 'previous', running: false });
  await assert.rejects(g.operations.start('candidate'), /identity changed/);
  g.setState({ version: 'candidate', running: false });
  g.options.assertPrepared = async () => { throw Error('receipt invalid'); };
  await assert.rejects(g.operations.start('candidate'), /receipt invalid/);
  assert.equal(f.launches(), 0); assert.equal(g.launches(), 0);
});
