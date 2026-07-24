import test from 'node:test';
import assert from 'node:assert/strict';
import type { FSWatcher } from 'node:fs';
import { watchBranches, type WatchFactory } from './branchWatch.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A fake `fs.watch`: captures each path's listener so the test can emit events, counts close(). */
function fakeWatch() {
  const listeners: Array<(event: string, filename: string | null) => void> = [];
  const paths: string[] = [];
  let closed = 0;
  const factory: WatchFactory = (path, listener) => {
    paths.push(path);
    listeners.push(listener);
    return { close: () => (closed += 1), on: () => {} } as unknown as FSWatcher;
  };
  return {
    factory,
    paths,
    emit: (filename: string | null) => listeners.forEach((l) => l('change', filename)),
    closedCount: () => closed,
  };
}

test('watchBranches watches the .git dir, not the HEAD file', () => {
  const fake = fakeWatch();
  const w = watchBranches(['/repo'], () => {}, { watchFactory: fake.factory });
  assert.deepEqual(fake.paths, ['/repo/.git']);
  w.stop();
});

test('watchBranches: a HEAD change fires onChange once, debounced across a burst', async () => {
  const fake = fakeWatch();
  let calls = 0;
  const w = watchBranches(['/repo'], () => (calls += 1), {
    debounceMs: 10,
    watchFactory: fake.factory,
  });
  fake.emit('HEAD');
  fake.emit('HEAD');
  fake.emit('HEAD');
  await sleep(30);
  assert.equal(calls, 1); // the burst git makes on one checkout coalesces to a single refresh
  w.stop();
});

test('watchBranches ignores non-HEAD churn (index, config, objects)', async () => {
  const fake = fakeWatch();
  let calls = 0;
  const w = watchBranches(['/repo'], () => (calls += 1), {
    debounceMs: 10,
    watchFactory: fake.factory,
  });
  fake.emit('index');
  fake.emit('config');
  await sleep(30);
  assert.equal(calls, 0);
  w.stop();
});

test('watchBranches fires on a null filename (platforms that omit it)', async () => {
  const fake = fakeWatch();
  let calls = 0;
  const w = watchBranches(['/repo'], () => (calls += 1), {
    debounceMs: 10,
    watchFactory: fake.factory,
  });
  fake.emit(null);
  await sleep(30);
  assert.equal(calls, 1);
  w.stop();
});

test('watchBranches: stop() cancels a pending fire and closes every watcher', async () => {
  const fake = fakeWatch();
  let calls = 0;
  const w = watchBranches(['/a', '/b'], () => (calls += 1), {
    debounceMs: 10,
    watchFactory: fake.factory,
  });
  fake.emit('HEAD'); // arms the debounce...
  w.stop(); // ...but we stop before it can fire
  await sleep(30);
  assert.equal(calls, 0);
  assert.equal(fake.closedCount(), 2);
});
