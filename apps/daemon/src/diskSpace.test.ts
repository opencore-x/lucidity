import test from 'node:test';
import assert from 'node:assert/strict';
import { DiskWatch, diskFullError, freeDiskBytes } from './diskSpace.js';

const GB = 1024 ** 3;

test('warns once per low spell, daily while it lasts, and retries an unreached phone', async () => {
  let free = 20 * GB, now = 0, reachable = false;
  const notified: number[] = [], alerted: number[] = [];
  const watch = new DiskWatch({
    free: async () => free, now: () => now,
    notify: async value => void notified.push(value),
    alert: value => (reachable && alerted.push(value), reachable),
  });
  await watch.check();
  assert.deepEqual(notified, []);
  free = GB;
  await watch.check();
  assert.deepEqual([notified.length, alerted.length], [1, 0]);
  reachable = true; now += 60_000;
  await watch.check();
  await watch.check();
  assert.deepEqual([notified.length, alerted.length], [1, 1]);
  free = 6 * GB; await watch.check(); free = GB; await watch.check();
  assert.deepEqual([notified.length, alerted.length], [1, 1], 'hovering near the line stays quiet');
  now += 24 * 60 * 60_000;
  await watch.check();
  assert.deepEqual([notified.length, alerted.length], [2, 2]);
  free = 20 * GB; await watch.check(); free = GB; await watch.check();
  assert.deepEqual([notified.length, alerted.length], [3, 3]);
});

test('recognises a full disk and reads the real free space', async () => {
  assert.equal(diskFullError(Object.assign(new Error('write failed'), { code: 'ENOSPC' }))?.code, 'disk_full');
  assert.equal(diskFullError(new Error('database or disk is full'))?.code, 'disk_full');
  assert.equal(diskFullError(new Error('File upload position changed.')), undefined);
  assert.ok(await freeDiskBytes(process.cwd()) > 0);
});
