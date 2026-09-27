import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Hono } from 'hono';
import { startTaskWorker, wakeTaskWorkersAfterWrite } from './taskWorkers.js';

const HOUR = 3_600_000;
const app = new Hono();
app.use('*', wakeTaskWorkersAfterWrite);
app.all('*', c => c.body(null, c.req.path.endsWith('/failed') ? 400 : 204));
const onError = (error: unknown) => { throw error; };

test('an empty queue stays quiet until hourly recovery or a successful task write', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  let runs = 0;
  const stop = startTaskWorker({ run: async () => { runs++; return null; }, onError });
  t.after(stop);
  t.mock.timers.tick(0); await setImmediate();
  assert.equal(runs, 1, 'recover durable work on startup');
  for (let minute = 0; minute < 59; minute++) {
    t.mock.timers.tick(60_000); await setImmediate();
  }
  assert.equal(runs, 1, 'no idle minute-by-minute polling');
  t.mock.timers.tick(60_000); await setImmediate();
  assert.equal(runs, 2, 'recover work from another replica hourly');
  await app.request('/api/tasks');
  await app.request('/api/tasks/failed', { method: 'POST' });
  await app.request('/api/command-events', { method: 'POST' });
  t.mock.timers.tick(0); await setImmediate();
  assert.equal(runs, 2, 'reads, failed writes and telemetry do not wake workers');
  for (const path of ['/api/tasks', '/api/quick-capture', '/api/commands', '/api/reminder-devices/device', '/api/smart-capture/grants/']) {
    await app.request(path, { method: 'POST' });
    t.mock.timers.tick(0); await setImmediate();
  }
  assert.equal(runs, 7);
});

test('known deadlines wake work without polling while waiting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  let runs = 0;
  const stop = startTaskWorker({ run: async () => ++runs === 1 ? 900_000 : null, onError });
  t.after(stop);
  t.mock.timers.tick(0); await setImmediate();
  t.mock.timers.tick(899_999); await setImmediate();
  assert.equal(runs, 1);
  t.mock.timers.tick(1); await setImmediate();
  assert.equal(runs, 2);
  t.mock.timers.tick(60_000); await setImmediate();
  assert.equal(runs, 2);
});

test('writes during a sweep are coalesced without losing the wakeup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let runs = 0;
  const stop = startTaskWorker({ run: async () => { if (++runs === 1) await blocked; return null; }, onError });
  t.after(stop);
  t.mock.timers.tick(0);
  await app.request('/api/tasks', { method: 'POST' });
  await app.request('/api/tasks', { method: 'POST' });
  t.mock.timers.tick(0); await setImmediate();
  assert.equal(runs, 1, 'no overlapping sweeps');
  release(); await setImmediate();
  t.mock.timers.tick(0); await setImmediate();
  assert.equal(runs, 2, 'the write after the queue read is still handled');
});

test('shutdown aborts and awaits active work, then ignores writes and deadlines', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  let runs = 0;
  const stop = startTaskWorker({
    run: async signal => {
      runs++;
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      return 1000;
    }, onError,
  });
  t.mock.timers.tick(0);
  await stop();
  await app.request('/api/tasks', { method: 'POST' });
  t.mock.timers.tick(2 * HOUR); await setImmediate();
  assert.equal(runs, 1);
});

test('database errors back off instead of keeping an unavailable database awake', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  let runs = 0, errors = 0;
  const stop = startTaskWorker({
    run: async () => { if (++runs === 1) throw new Error('offline'); return null; },
    onError: () => { errors++; },
  });
  t.after(stop);
  t.mock.timers.tick(0); await setImmediate();
  assert.equal(errors, 1);
  t.mock.timers.tick(899_999); await setImmediate();
  assert.equal(runs, 1);
  t.mock.timers.tick(1); await setImmediate();
  assert.equal(runs, 2);
});
