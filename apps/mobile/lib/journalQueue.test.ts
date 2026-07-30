import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JournalQueue,
  classifyUploadStatus,
  type PendingSegment,
  type JournalQueueStore,
  type UploadOutcome,
} from './journalQueue.js';

function memoryStore(seed: PendingSegment[] = []): JournalQueueStore & { rows: PendingSegment[] } {
  const box = {
    rows: seed,
    async load() {
      return box.rows;
    },
    async save(pending: PendingSegment[]) {
      box.rows = pending.map((p) => ({ ...p }));
    },
  };
  return box;
}

let seq = 0;
const cap = (over: Partial<PendingSegment> = {}) => ({
  id: `019fb500-0000-7000-8000-${String(++seq).padStart(12, '0')}`,
  localDate: '2026-07-20',
  capturedAt: '2026-07-20T09:00:00.000Z',
  transcript: 'Visited Jaquar about the sauna project.',
  source: 'voice' as const,
  ...over,
});

// A 2xx is the only success. Everything else is a decision about whether the capture
// itself is the problem.
test('classify: 2xx is ok', () => {
  assert.equal(classifyUploadStatus(200), 'ok');
  assert.equal(classifyUploadStatus(201), 'ok');
});

// These describe the payload — retrying cannot change the answer.
test('classify: payload errors are permanent', () => {
  for (const s of [400, 404, 409, 413, 422]) {
    assert.equal(classifyUploadStatus(s), 'drop', `status ${s}`);
  }
});

// An expired token, a rate limit and a bad gateway are all temporary from the phone's
// side. Treating any of them as fatal throws away someone's day.
test('classify: auth, rate limit and server errors retry', () => {
  for (const s of [401, 403, 408, 429, 500, 502, 503]) {
    assert.equal(classifyUploadStatus(s), 'retry', `status ${s}`);
  }
});

test('enqueue persists before the network is touched', async () => {
  const store = memoryStore();
  const q = new JournalQueue({ store, upload: async () => 'ok' });
  await q.enqueue(cap());
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0]!.attempts, 0);
});

test('the same id twice is one capture, not two', async () => {
  const q = new JournalQueue({ upload: async () => 'ok' });
  const one = cap();
  await q.enqueue(one);
  await q.enqueue(one);
  assert.equal(q.size, 1);
});

test('a successful flush drains the queue', async () => {
  const store = memoryStore();
  const q = new JournalQueue({ store, upload: async () => 'ok' });
  await q.enqueue(cap());
  await q.enqueue(cap());
  const r = await q.flush();
  assert.deepEqual(r, { uploaded: 2, dropped: 0, remaining: 0 });
  assert.equal(store.rows.length, 0);
});

// The core promise: no signal must never cost you the words.
test('a dead network keeps every capture', async () => {
  const store = memoryStore();
  const q = new JournalQueue({
    store,
    upload: async () => {
      throw new Error('Network request failed');
    },
  });
  await q.enqueue(cap());
  await q.enqueue(cap());
  const r = await q.flush();
  assert.equal(r.uploaded, 0);
  assert.equal(r.remaining, 2);
  assert.equal(store.rows.length, 2);
});

// Fifty doomed requests cost battery to learn what the first one already said.
test('a retry stops the pass instead of grinding through the rest', async () => {
  let calls = 0;
  const q = new JournalQueue({
    upload: async () => {
      calls++;
      return 'retry';
    },
  });
  for (let i = 0; i < 5; i++) await q.enqueue(cap());
  await q.flush();
  assert.equal(calls, 1);
});

// A capture the server will never accept must not wedge the queue behind it.
test('a permanently rejected capture is dropped and the rest go through', async () => {
  const bad = cap({ transcript: 'x' });
  const q = new JournalQueue({
    upload: async (s) => (s.id === bad.id ? 'drop' : 'ok'),
  });
  await q.enqueue(bad);
  await q.enqueue(cap());
  const r = await q.flush();
  assert.deepEqual(r, { uploaded: 1, dropped: 1, remaining: 0 });
});

test('captures leave in the order they were lived', async () => {
  const seen: string[] = [];
  const q = new JournalQueue({
    upload: async (s) => {
      seen.push(s.transcript);
      return 'ok';
    },
  });
  await q.enqueue(cap({ transcript: 'morning' }));
  await q.enqueue(cap({ transcript: 'noon' }));
  await q.enqueue(cap({ transcript: 'evening' }));
  await q.flush();
  assert.deepEqual(seen, ['morning', 'noon', 'evening']);
});

// An outage lasting days must not cost anyone their journal — but one item that keeps
// failing must not hold up everything behind it either. It rotates, it is never binned.
test('a repeatedly failing capture rotates instead of blocking, and survives', async () => {
  const stubborn = cap({ transcript: 'stubborn' });
  const q = new JournalQueue({
    maxAttemptsBeforeRotate: 3,
    upload: async (s) => (s.transcript === 'stubborn' ? 'retry' : 'ok'),
  });
  await q.enqueue(stubborn);
  await q.enqueue(cap({ transcript: 'fine' }));

  await q.flush();
  await q.flush();
  await q.flush();

  assert.equal(q.list()[0]!.transcript, 'fine', 'the healthy capture is now at the head');
  assert.ok(
    q.list().some((p) => p.transcript === 'stubborn'),
    'the failing capture is still queued, not discarded',
  );

  const r = await q.flush();
  assert.equal(r.uploaded, 1, 'the capture behind it finally gets through');
});

// The kill case: words on disk, app dies, words still there.
test('captures survive a relaunch', async () => {
  const store = memoryStore();
  const first = new JournalQueue({
    store,
    upload: async () => {
      throw new Error('offline');
    },
  });
  await first.enqueue(cap({ transcript: 'said before the crash' }));
  await first.flush();

  const revived = new JournalQueue({ store, upload: async () => 'ok' });
  await revived.hydrate();
  assert.equal(revived.size, 1);
  assert.equal(revived.list()[0]!.transcript, 'said before the crash');

  const r = await revived.flush();
  assert.equal(r.uploaded, 1);
});

test('hydrate ignores corrupt rows rather than failing the whole queue', async () => {
  const store = memoryStore([
    cap({ transcript: 'good' }) as PendingSegment,
    { id: 'x' } as unknown as PendingSegment,
    null as unknown as PendingSegment,
  ]);
  const q = new JournalQueue({ store, upload: async () => 'ok' });
  await q.hydrate();
  assert.equal(q.size, 1);
  assert.equal(q.list()[0]!.transcript, 'good');
});

test('hydrate does not duplicate what is already queued', async () => {
  const one = cap();
  const store = memoryStore([{ ...one, attempts: 0 }]);
  const q = new JournalQueue({ store, upload: async () => 'ok' });
  await q.enqueue(one);
  await q.hydrate();
  assert.equal(q.size, 1);
});

test('the queue is bounded', async () => {
  const q = new JournalQueue({ maxPending: 3, upload: async () => 'retry' });
  for (let i = 0; i < 6; i++) await q.enqueue(cap({ transcript: `n${i}` }));
  assert.equal(q.size, 3);
  assert.equal(q.list()[0]!.transcript, 'n3', 'the oldest undeliverable ones go first');
});

// Two flushes racing (a foreground event and a timer) must not upload anything twice.
test('concurrent flushes do not double-upload', async () => {
  let calls = 0;
  const q = new JournalQueue({
    upload: async (s) => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return 'ok';
    },
  });
  await q.enqueue(cap());
  await q.enqueue(cap());
  await Promise.all([q.flush(), q.flush()]);
  assert.equal(calls, 2);
  assert.equal(q.size, 0);
});
