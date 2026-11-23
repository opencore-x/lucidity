import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdateServiceLifetime } from './serviceLifetime.js';

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture(overrides: Partial<Parameters<typeof createUpdateServiceLifetime>[0]> = {}) {
  const calls: string[] = [];
  const lifetime = createUpdateServiceLifetime({
    async publishControl() { calls.push('publish'); return { async close() { calls.push('control'); } }; },
    stopPolling() { calls.push('polling'); }, stopConnection() { calls.push('connection'); },
    async stopService() { calls.push('service'); }, closeJournal() { calls.push('journal'); }, ...overrides,
  });
  return { ...lifetime, calls };
}

test('ordinary startup/shutdown never publishes helper control and stop is shared', async () => {
  const f = fixture(); assert.deepEqual(f.calls, []);
  const stopped = f.stop(); assert.equal(f.stop(), stopped);
  await assert.rejects(f.enableHandoverControl(), /stopping/);
  await stopped;
  assert.deepEqual(f.calls, ['polling', 'connection', 'service', 'journal']);
});

test('concurrent explicit enable shares publication and shutdown closes control first', async () => {
  const f = fixture();
  const enabled = f.enableHandoverControl(); assert.equal(f.enableHandoverControl(), enabled);
  await enabled; await f.enableHandoverControl(); await f.stop();
  assert.deepEqual(f.calls, ['publish', 'polling', 'control', 'connection', 'service', 'journal']);
});

test('shutdown during publication closes the late endpoint before releasing the journal', async () => {
  const pending = deferred<{ close(): Promise<void> }>();
  const f = fixture({ publishControl: () => pending.promise });
  const enabled = f.enableHandoverControl();
  const rejected = assert.rejects(enabled, /stopped during/);
  const stopped = f.stop();
  await Promise.resolve(); assert.deepEqual(f.calls, ['polling']);
  pending.resolve({ async close() { f.calls.push('late-control'); } });
  await rejected; await stopped;
  assert.deepEqual(f.calls, ['polling', 'late-control', 'connection', 'service', 'journal']);
});

test('failed publication can be explicitly retried without leaking service ownership', async () => {
  let attempts = 0;
  const f = fixture({ async publishControl() {
    if (++attempts === 1) throw Error('Permission check failed');
    return { async close() { f.calls.push('control'); } };
  } });
  await assert.rejects(f.enableHandoverControl(), /Permission/);
  await f.enableHandoverControl(); assert.equal(attempts, 2);
  await f.stop(); assert.deepEqual(f.calls, ['polling', 'control', 'connection', 'service', 'journal']);
});

test('publication failure during shutdown cannot reopen control or skip cleanup', async () => {
  const pending = deferred<{ close(): Promise<void> }>();
  const f = fixture({ publishControl: () => pending.promise });
  const rejected = assert.rejects(f.enableHandoverControl(), /Permission/);
  const stopped = f.stop(); pending.reject(Error('Permission check failed'));
  await rejected; await stopped;
  await assert.rejects(f.enableHandoverControl(), /stopping/);
  assert.deepEqual(f.calls, ['polling', 'connection', 'service', 'journal']);
});

test('control or connection cleanup failures still stop the service and release its journal', async () => {
  for (const fail of ['control', 'connection', 'polling']) {
    const f = fixture({
      async publishControl() { return { async close() { if (fail === 'control') throw Error(fail); } }; },
      stopConnection() { if (fail === 'connection') throw Error(fail); },
      stopPolling() { if (fail === 'polling') throw Error(fail); },
    });
    await f.enableHandoverControl(); await assert.rejects(f.stop(), new RegExp(fail));
    assert.deepEqual(f.calls, ['service', 'journal']);
  }
});

test('journal ownership survives failed service shutdown; duplicate stops do not release it', async () => {
  const pending = deferred<void>();
  const f = fixture({ stopService: () => pending.promise });
  const stop = f.stop(), rejected = assert.rejects(stop, /Child still running/);
  await Promise.resolve(); assert.equal(f.calls.includes('journal'), false);
  pending.reject(Error('Child still running')); await rejected;
  assert.equal(f.stop(), stop); await assert.rejects(f.stop(), /Child still running/);
  assert.equal(f.calls.includes('journal'), false);
});
