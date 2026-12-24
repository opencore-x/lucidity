import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { freezeCodeSend } from '@lucidity/shared';
import { createStore } from 'zustand/vanilla';
import { OutboxRunner, type OutboxEdit, type OutboxItem } from './outbox';
import { fileOutbox, storedOutbox } from './outboxStorage';
import { makeMobileCodeRequest } from './roomClient';

const draft: OutboxItem = {
  id: '01900000-0000-7000-8000-000000000081', computerId: 'computer', key: 'code:repo',
  text: 'Keep this draft', createdAt: 0,
};
const recovery: OutboxEdit = { ...draft, key: 'queued-code-edit', editDraftKey: draft.key };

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

test('a failed withdrawal never hands an editable copy alongside the live queued item', async () => {
  let release!: () => void;
  let fail = true;
  const store = createStore(storedOutbox({
    read: async () => [draft],
    write: async () => {
      await new Promise<void>(done => { release = done; });
      if (fail) throw new Error('Disk failure');
    },
  }));
  await store.getState().activate('account');
  const copies: OutboxItem[] = [];
  const edit = () => store.getState().takeUnsent(draft.id, draft.key, draft.computerId, () => true)
    .then(item => copies.push(item));
  const refused = assert.rejects(edit(), /Could not save/);
  await Promise.resolve();
  assert.deepEqual(store.getState().items, [draft]);
  assert.deepEqual(copies, []);
  release();
  await refused;
  assert.deepEqual(store.getState().items, [draft]);
  assert.deepEqual(copies, []);

  fail = false;
  const edited = edit();
  await Promise.resolve();
  assert.deepEqual(copies, []);
  release();
  await edited;
  assert.deepEqual(store.getState().items, []);
  assert.deepEqual(copies, [recovery]);
  assert.deepEqual(store.getState().edits, [recovery]);
});

test('an edit queued behind a frozen send cannot withdraw the attempted item', async () => {
  let release!: () => void;
  const store = createStore(storedOutbox({
    read: async () => [draft],
    write: async () => { await new Promise<void>(done => { release = done; }); },
  }));
  await store.getState().activate('account');
  const wire = makeMobileCodeRequest({ id: draft.id, repoId: 'repo', prompt: draft.text, mode: 'in-place', revision: '4' });
  const frozen = store.getState().patch(draft.id, { sent: { wire } });
  const edit = assert.rejects(store.getState().takeUnsent(draft.id, draft.key, draft.computerId, () => true), /already be on your computer/);
  await Promise.resolve();
  release();
  await Promise.all([frozen, edit]);
  assert.deepEqual(store.getState().items[0]?.sent?.wire, wire);
});

test('a committed withdrawal after an account switch returns only the original scoped draft', async () => {
  let release!: () => void;
  const disk = new Map([['first', [draft]]]);
  const store = createStore(storedOutbox({
    read: async account => disk.get(account) ?? [],
    async write(account, items) {
      await new Promise<void>(done => { release = done; });
      disk.set(account, items);
    },
  }));
  await store.getState().activate('first');
  const edited = store.getState().takeUnsent(draft.id, draft.key, draft.computerId, () => true);
  await Promise.resolve();
  const switched = store.getState().activate('second');
  release();
  assert.deepEqual(await edited, recovery);
  await switched;
  assert.equal(store.getState().account, 'second');
  assert.deepEqual(store.getState().items, []);
  assert.deepEqual(store.getState().edits, []);
  assert.deepEqual(disk.get('first'), [recovery]);
  assert.equal(disk.has('second'), false);
});

test('a verified send keeps its frozen authorization and bytes across outbox updates', async () => {
  let saved = [draft];
  const disk = {
    read: async () => JSON.parse(JSON.stringify(saved)) as OutboxItem[],
    write: async (_account: string, items: OutboxItem[]) => { saved = items; },
  };
  const store = createStore(storedOutbox(disk));
  await store.getState().activate('account');
  const wire = makeMobileCodeRequest({ id: draft.id, repoId: 'repo', prompt: draft.text, revision: '0',
    workerId: '01900000-0000-7000-8000-000000000082' });
  const frozen = freezeCodeSend({ accountId: 'account', computerId: 'computer', deviceId: 'phone', protocol: 1 },
    wire, body => createHash('sha256').update(body).digest('hex'));
  await store.getState().patch(draft.id, { sent: { wire, frozen } });
  await assert.rejects(store.getState().patch(draft.id, { sent: { wire } }), /cannot change/);
  await assert.rejects(store.getState().patch(draft.id, { text: 'Changed' }), /cannot change/);
  await store.getState().patch(draft.id, { note: 'Waiting for a receipt' });
  const reopened = createStore(storedOutbox(disk));
  await reopened.getState().activate('account');
  assert.deepEqual(reopened.getState().items[0]?.sent?.frozen, frozen);
});
