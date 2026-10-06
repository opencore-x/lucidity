import assert from 'node:assert/strict';
import test from 'node:test';
import { createTaskDatabaseLeases } from './task-lease';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('a quick remount waits for the old database close before opening its file', async () => {
  const leases = createTaskDatabaseLeases();
  const closing = deferred<void>();
  const startedClosing = deferred<void>();
  const events: string[] = [];
  const first = leases.acquire('alice', async () => ({
    close: async () => {
      events.push('closing');
      startedClosing.resolve();
      await closing.promise;
      events.push('closed');
    },
  }));
  await first.ready;
  const stopped = first.release();
  const next = leases.acquire('alice', async () => {
    events.push('opened');
    return { close: async () => {} };
  });
  await startedClosing.promise;
  assert.deepEqual(events, ['closing']);
  closing.resolve();
  await stopped;
  await next.ready;
  assert.deepEqual(events, ['closing', 'closed', 'opened']);
  await next.release();
});

test('signing out while the database opens closes the late handle', async () => {
  const leases = createTaskDatabaseLeases();
  const opening = deferred<{ close(): Promise<void> }>();
  let closed = false;
  const lease = leases.acquire('alice', () => opening.promise);
  await Promise.resolve();
  const stopped = lease.release();
  opening.resolve({
    close: async () => {
      closed = true;
    },
  });
  await stopped;
  assert.equal(closed, true);
});

test('a failed open can be retried and an account clear waits for its handles', async () => {
  const leases = createTaskDatabaseLeases();
  const failed = leases.acquire('alice', async () => {
    throw new Error('storage unavailable');
  });
  await assert.rejects(failed.ready, /storage unavailable/);
  await failed.release();
  let closed = false;
  const next = leases.acquire('alice', async () => ({
    close: async () => {
      closed = true;
    },
  }));
  await next.ready;
  await leases.releaseMatching((scope) => scope === 'alice');
  assert.equal(closed, true);
});

test('a failed close cannot be bypassed by opening another handle to the same file', async () => {
  const leases = createTaskDatabaseLeases();
  const first = leases.acquire('alice', async () => ({
    close: async () => {
      throw new Error('close failed');
    },
  }));
  await first.ready;
  await assert.rejects(first.release(), /close failed/);
  const next = leases.acquire('alice', async () => {
    assert.fail('must not reopen a handle that failed to close');
  });
  await assert.rejects(next.ready, /close failed/);
  await assert.rejects(next.release(), /close failed/);
  const third = leases.acquire('alice', async () => {
    assert.fail('failed close must remain blocked');
  });
  await assert.rejects(third.ready, /close failed/);
  await assert.rejects(third.release(), /close failed/);
});
