import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from 'zustand/vanilla';
import { OutboxRunner, type OutboxItem } from './outbox';
import { fileOutbox, storedOutbox } from './outboxStorage';

const draft: OutboxItem = {
  id: '01900000-0000-7000-8000-000000000081', computerId: 'computer', key: 'code:repo',
  text: 'Keep this draft', createdAt: 0,
};

test('an interrupted outbox replacement recovers the prior committed copy', async () => {
  const files = new Map([['fixture.tmp', JSON.stringify([draft])]]);
  let trip = false;
  const disk = fileOutbox(account => account, {
    exists: async path => files.has(path),
    read: async path => files.get(path)!,
    write: async (path, contents) => { files.set(path, contents); },
    async move(from, to) {
      files.delete(to); // iOS removes the destination before moving.
      if (trip && from.endsWith('.pending')) throw new Error('Interrupted replacement');
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    remove: async path => { files.delete(path); },
  });
  assert.deepEqual(await disk.read('fixture'), [draft], 'read a pre-upgrade recovery file');
  await disk.write('fixture', [{ ...draft, text: 'Committed' }]);
  trip = true;
  await assert.rejects(disk.write('fixture', [{ ...draft, text: 'Staged' }]), /Interrupted replacement/);
  files.set('fixture.pending', JSON.stringify([{ ...draft, text: 'Never committed' }]));
  assert.equal((await disk.read('fixture'))[0]?.text, 'Committed');
  trip = false;
  await disk.write('fixture', []);
  assert.deepEqual(await disk.read('fixture'), []);
});

test('the real outbox runner never dispatches an uncommitted or failed save', async t => {
  let release!: () => void;
  let fail = false;
  let dispatches = 0;
  const writes: OutboxItem[][] = [];
  const store = createStore(storedOutbox({
    read: async () => [],
    async write(_account, items) {
      if (items.length) await new Promise<void>(resolve => { release = resolve; });
      if (fail) throw new Error('disk rejected the write');
      writes.push(items);
    },
  }));
  await store.getState().activate('fixture');
  const runner = new OutboxRunner({
    items: () => store.getState().items, scope: () => store.getState().generation,
    add: store.getState().add, patch: store.getState().patch, remove: store.getState().remove,
    ready: () => ({ ready: true }),
    attempt: async () => { dispatches++; return { state: 'accepted' }; },
  });
  t.after(() => runner.stop());

  const rejected = runner.submit(draft, async () => { dispatches++; return { state: 'accepted' }; });
  await Promise.resolve();
  runner.kick(true);
  assert.equal(dispatches, 0);
  assert.deepEqual(store.getState().items, []);
  fail = true; release();
  await assert.rejects(rejected, /draft is kept/);
  assert.equal(dispatches, 0);
  assert.equal(writes.length, 0);

  fail = false;
  const queued = runner.submit(draft, async () => { dispatches++; return { state: 'waiting' }; });
  await Promise.resolve();
  assert.equal(dispatches, 0);
  release(); await queued;
  assert.equal(dispatches, 1);
  assert.equal(writes[0]?.[0]?.text, draft.text);
});

test('account changes hide an in-flight save from the new account', async () => {
  let release!: () => void;
  const disk = new Map<string, OutboxItem[]>();
  const store = createStore(storedOutbox({
    read: async account => disk.get(account) ?? [],
    async write(account, items) {
      await new Promise<void>(resolve => { release = resolve; });
      disk.set(account, items);
    },
  }));
  await store.getState().activate('first');
  const save = assert.rejects(store.getState().add(draft), /sign-in or outbox changed/);
  await Promise.resolve();
  const switched = store.getState().activate('second');
  release();
  await Promise.all([save, switched]);
  assert.deepEqual(store.getState().items, []);
  await store.getState().activate('first');
  assert.deepEqual(store.getState().items, [draft]);
});
