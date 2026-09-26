import assert from 'node:assert/strict';
import test from 'node:test';
import { startTrashOperation } from './trashOperation';

test('Undo waits for deletion and repeated Undo restores only once', async () => {
  const calls: string[] = [];
  let confirm!: () => void;
  const operation = startTrashOperation(() => {
    calls.push('delete');
    return new Promise<void>((resolve) => { confirm = resolve; });
  }, async () => { calls.push('restore'); });
  const undo = operation.undo();
  assert.equal(operation.undo(), undo);
  assert.deepEqual(calls, ['delete']);
  confirm();
  await undo;
  assert.deepEqual(calls, ['delete', 'restore']);
});

test('failed deletion never attempts restoration', async () => {
  let restored = false;
  const operation = startTrashOperation(async () => { throw new Error('Offline'); }, async () => { restored = true; });
  await assert.rejects(operation.removed, /Offline/);
  await assert.rejects(operation.undo(), /Offline/);
  assert.equal(restored, false);
});
