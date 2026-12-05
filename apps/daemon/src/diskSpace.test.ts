import test from 'node:test';
import assert from 'node:assert/strict';
import { DiskWatch, diskFailure, formatSpace, freeDiskBytes, onDiskFailure } from './diskSpace.js';

const MB = 1024 ** 2, GB = 1024 * MB, HOUR = 60 * 60_000;

function fixture() {
  const state = { free: 3 * GB, now: 0, reachable: true };
  const notified: string[] = [], alerted: string[] = [];
  const watch = new DiskWatch({
    free: async () => state.free, now: () => state.now,
    notify: async (_free, kind) => void notified.push(kind),
    alert: (_free, kind) => (state.reachable && alerted.push(kind), state.reachable),
  });
  return { state, notified, alerted, watch };
}

test('stays quiet above 700 MB, warns once per low spell and daily while it lasts', async () => {
  const { state, notified, alerted, watch } = fixture();
  await watch.check();
  state.free = 800 * MB; await watch.check();
  assert.deepEqual(notified, []);
  state.free = 500 * MB; state.reachable = false; await watch.check();
  assert.deepEqual([notified.length, alerted.length], [1, 0]);
  state.reachable = true; await watch.check(); await watch.check();
  assert.deepEqual([notified.length, alerted.length], [1, 1], 'the unreached phone is retried');
  state.free = GB; await watch.check(); state.free = 500 * MB; await watch.check();
  assert.equal(notified.length, 1, 'hovering near the line stays quiet');
  state.now += 24 * HOUR; await watch.check();
  assert.equal(notified.length, 2);
  state.free = 3 * GB; await watch.check(); state.free = 500 * MB; await watch.check();
  assert.deepEqual([notified.length, alerted.length], [3, 3]);
});

test('a failed write warns at once whatever is free, at most hourly', async () => {
  const { state, notified, alerted, watch } = fixture();
  state.reachable = false;
  await Promise.all([watch.failure(), watch.failure()]);
  assert.deepEqual(notified, ['disk_full']);
  state.reachable = true; await watch.check(); await watch.check();
  assert.deepEqual(alerted, ['disk_full'], 'the phone hears about it once the relay is back');
  state.now += HOUR; state.free = 500 * MB;
  await watch.failure(); await watch.check();
  assert.deepEqual(notified, ['disk_full', 'disk_full'], 'the low check does not repeat a failure warning');
  assert.deepEqual(alerted, ['disk_full', 'disk_full']);
});

test('recognises a full disk, reports it and reads the real free space', async t => {
  let reports = 0;
  onDiskFailure(() => void reports++);
  t.after(() => onDiskFailure(undefined));
  assert.equal(diskFailure(Object.assign(new Error('write failed'), { code: 'ENOSPC' }))?.code, 'disk_full');
  assert.equal(diskFailure('Automations: Error: database or disk is full')?.code, 'disk_full');
  assert.equal(diskFailure(new Error('File upload position changed.')), undefined);
  assert.equal(reports, 2);
  assert.deepEqual([formatSpace(500 * MB), formatSpace(3 * GB)], ['500 MB', '3.0 GB']);
  assert.ok(await freeDiskBytes(process.cwd()) > 0);
});
