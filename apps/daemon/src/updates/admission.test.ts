import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkAdmission } from './admission.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

test('nested work finishes after pause, but callbacks from completed work cannot bypass it', async () => {
  const gate = new WorkAdmission();
  gate.resume();
  const continueWork = deferred(), callback = deferred();
  let late!: Promise<void>;
  let nested = false;
  const work = gate.run(async () => {
    late = callback.promise.then(() => gate.run(async () => {}));
    await continueWork.promise;
    await gate.run(async () => { nested = true; });
  });
  let drained = false;
  const drain = gate.pause().then(() => { drained = true; });
  await assert.rejects(gate.run(async () => {}), /paused/);
  assert.equal(drained, false);
  continueWork.resolve();
  await work;
  await drain;
  assert.equal(nested, true);
  callback.resolve();
  await assert.rejects(late, /paused/);
  assert.equal(gate.activeCount, 0);
});

test('controls can finish active work during draining without admitting new work', async () => {
  const gate = new WorkAdmission();
  gate.resume();
  const finish = gate.enter(), controlDone = deferred();
  let drained = false;
  const drain = gate.pause().then(() => { drained = true; });
  const control = gate.control(async () => {
    await assert.rejects(gate.run(async () => {}), /paused/);
    finish();
    await controlDone.promise;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(drained, false);
  controlDone.resolve();
  await control;
  await drain;
  await assert.rejects(gate.control(async () => {}), /paused/);
});

test('resume wakes subscribers once and respects unsubscribe', async () => {
  const gate = new WorkAdmission();
  let calls = 0;
  const unsubscribe = gate.onResume(() => { calls++; });
  gate.resume();
  gate.resume();
  assert.equal(calls, 1);
  await gate.pause();
  unsubscribe();
  gate.resume();
  assert.equal(calls, 1);
});
