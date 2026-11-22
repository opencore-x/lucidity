import test from 'node:test';
import assert from 'node:assert/strict';
import { DraftUploads } from './draftUploads';

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('selection uploads while composing and Send joins instead of uploading again', async () => {
  const blocked = gate();
  const calls: string[] = [];
  const uploads = new DraftUploads<string>(
    (item) => item,
    async (item, check) => {
      calls.push(item);
      await blocked.promise;
      check();
    },
    () => {}
  );
  uploads.select(['document', 'video']);
  await Promise.resolve();
  assert.deepEqual(calls, ['document']);
  const sending = uploads.wait(['document', 'video']);
  uploads.select(['document', 'video']);
  blocked.resolve();
  await sending;
  await uploads.wait(['document', 'video']);
  assert.deepEqual(calls, ['document', 'video']);
});

test('removal invalidates in-flight Send but lets remaining uploads finish', async () => {
  const blocked = gate();
  const uploads = new DraftUploads<string>(
    (item) => item,
    async (_item, check) => {
      await blocked.promise;
      check();
    },
    () => {}
  );
  uploads.select(['removed', 'kept']);
  const sending = uploads.wait(['removed', 'kept']);
  uploads.select(['kept']);
  blocked.resolve();
  await assert.rejects(sending, /cancelled/);
  await uploads.wait(['kept']);
});

test('failed pre-upload is quiet, retries only on Send, and keeps the item identity', async () => {
  let calls = 0;
  let status = '';
  const uploads = new DraftUploads<string>(
    (item) => item,
    async () => {
      if (++calls === 1) throw new Error('Disconnected');
    },
    (next) => {
      status = next;
    }
  );
  uploads.select(['video']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(status, /retry/);
  uploads.select(['video']);
  assert.equal(calls, 1);
  await uploads.wait(['video']);
  assert.equal(calls, 2);
  assert.equal(status, '');
});

test('cancel keeps the draft paused until Send and cannot accept a late receipt', async () => {
  const blocked = gate();
  let calls = 0;
  const uploads = new DraftUploads<string>(
    (item) => item,
    async (_item, check) => {
      calls++;
      await blocked.promise;
      check();
    },
    () => {}
  );
  uploads.select(['file']);
  await Promise.resolve();
  const sending = uploads.wait(['file']);
  uploads.cancel();
  uploads.select(['file']);
  blocked.resolve();
  await assert.rejects(sending, /cancelled/);
  await uploads.wait(['file']);
  assert.equal(calls, 2);
});

test('leaving a draft invalidates ready and pending work without updating an unmounted view', async () => {
  const blocked = gate();
  let updates = 0;
  const uploads = new DraftUploads<string>(
    (item) => item,
    async (_item, check) => {
      await blocked.promise;
      check();
    },
    () => {
      updates++;
    }
  );
  uploads.select(['file']);
  const sending = uploads.wait(['file']);
  uploads.dispose();
  const before = updates;
  blocked.resolve();
  await assert.rejects(sending, /cancelled/);
  assert.equal(updates, before);
  await assert.rejects(uploads.wait(['file']), /draft changed/);
});

test('Send rechecks a long-lived draft instead of trusting an expired ready receipt', async () => {
  let now = 0, calls = 0;
  const uploads = new DraftUploads<string>(item => item, async () => { calls++; }, () => {}, () => now);
  uploads.select(['document']);
  await uploads.wait(['document']);
  assert.equal(calls, 1);
  now += 61 * 60_000;
  await uploads.wait(['document']);
  assert.equal(calls, 2);
});
