import assert from 'node:assert/strict';
import test from 'node:test';
import { HistoryReads } from './historyReads';

test('an invalidation during a history read fetches the latest tail once after it finishes', async () => {
  const reads = new HistoryReads();
  let finish!: () => void;
  const calls: string[] = [];
  const pending = reads.run('mac/main', async () => {
    calls.push('old snapshot');
    await new Promise<void>(resolve => { finish = resolve; });
  });
  await Promise.resolve();
  const followup = reads.run('mac/main', async () => { calls.push('intermediate'); });
  assert.equal(reads.run('mac/main', async () => { calls.push('newest snapshot'); }), pending);
  assert.equal(followup, pending);
  assert.deepEqual(calls, ['old snapshot']);
  finish();
  await pending;
  assert.deepEqual(calls, ['old snapshot', 'newest snapshot']);
});

test('a failed read releases its slot so retry can recover without blocking another computer', async () => {
  const reads = new HistoryReads();
  let reject!: (error: Error) => void;
  const pending = reads.run('mac/main', () => new Promise<void>((_resolve, fail) => { reject = fail; }));
  let otherLoaded = false;
  await reads.run('pc/main', async () => { otherLoaded = true; });
  assert.equal(otherLoaded, true);
  reject(new Error('Disconnected'));
  await assert.rejects(pending, /Disconnected/);
  let recovered = false;
  await reads.run('mac/main', async () => { recovered = true; });
  assert.equal(recovered, true);
});

test('an invalidation survives a failed read even without a visible conversation retry timer', async () => {
  const reads = new HistoryReads();
  let fail!: (error: Error) => void;
  const stale = reads.run('mac/worker', () => new Promise<void>((_resolve, reject) => { fail = reject; }));
  await Promise.resolve();
  let loaded = false;
  const fresh = reads.run('mac/worker', async () => { loaded = true; });
  fail(new Error('Older page unavailable'));
  await Promise.all([stale, fresh]);
  assert.equal(loaded, true);
});

test('an invalidation arriving as the previous read settles is not lost', async () => {
  const reads = new HistoryReads();
  let loaded = false, followup: Promise<void> | undefined;
  await reads.run('mac/main', async () => {
    queueMicrotask(() => queueMicrotask(() => {
      followup = reads.run('mac/main', async () => { loaded = true; });
    }));
  });
  await followup;
  assert.equal(loaded, true);
});

test('recovery runs only the newest invalidation and releases the slot when both reads fail', async () => {
  const reads = new HistoryReads();
  let fail!: (error: Error) => void;
  const calls: string[] = [];
  const first = reads.run('mac/main', () => new Promise<void>((_resolve, reject) => { fail = reject; }));
  await Promise.resolve();
  reads.run('mac/main', async () => { calls.push('superseded'); });
  const last = reads.run('mac/main', async () => { calls.push('latest'); throw new Error('Still offline'); });
  fail(new Error('Read failed'));
  await assert.rejects(first, /Still offline/);
  await assert.rejects(last, /Still offline/);
  assert.deepEqual(calls, ['latest']);
  await reads.run('mac/main', async () => { calls.push('reconnected'); });
  assert.deepEqual(calls, ['latest', 'reconnected']);
});
