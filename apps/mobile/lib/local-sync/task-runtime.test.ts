import assert from 'node:assert/strict';
import test from 'node:test';
import type { AbstractPowerSyncDatabase } from '@powersync/common';
import {
  captureTaskRuntime,
  registerTaskRuntime,
  withTaskRuntime,
} from './task-runtime';

test('a late result from the previous account cannot be returned after switching accounts', async () => {
  const database = {} as AbstractPowerSyncDatabase;
  let active = true;
  const alice = {
    database,
    userId: 'alice',
    assertActive: () => {
      if (!active) throw new Error('closed');
    },
  };
  const removeAlice = registerTaskRuntime(alice);
  let finish!: (value: string) => void;
  const result = withTaskRuntime(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  active = false;
  const bob = { database, userId: 'bob', assertActive() {} };
  const removeBob = registerTaskRuntime(bob);
  removeAlice();
  assert.equal(captureTaskRuntime(), bob);
  finish('private Alice result');
  await assert.rejects(result, /closed/);
  removeBob();
  assert.throws(captureTaskRuntime, /still opening/);
});

test('an Undo captured by one account cannot run in the next account even when the task is shared', async (t) => {
  const database = {} as AbstractPowerSyncDatabase;
  let aliceActive = true;
  const alice = {
    database,
    userId: 'alice',
    assertActive() {
      if (!aliceActive) throw new Error('Alice session closed');
    },
  };
  const removeAlice = registerTaskRuntime(alice);
  t.after(removeAlice);
  const requestRuntime = captureTaskRuntime();
  const writes: string[] = [];
  const undo = () => withTaskRuntime(async () => {
    // The API facade resolves the runtime at invocation, just as completion Undo does.
    writes.push(captureTaskRuntime().userId);
  }, requestRuntime);
  await undo();
  assert.deepEqual(writes, ['alice']);
  aliceActive = false;
  const removeBob = registerTaskRuntime({ database, userId: 'bob', assertActive() {} });
  t.after(removeBob);
  await assert.rejects(undo(), /Alice session closed/);
  assert.deepEqual(writes, ['alice']);
});
