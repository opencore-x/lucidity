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
