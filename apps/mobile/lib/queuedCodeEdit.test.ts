import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from 'zustand/vanilla';
import { storedComputerDrafts } from './computerDraftStorage';
import { OutboxRunner, type OutboxItem } from './outbox';
import { fileOutbox, replaceCommittedFile, storedOutbox, type CommittedFileOperations } from './outboxStorage';
import { queuedCodeEditKey, transferQueuedCodeEdit } from './queuedCodeEdit';

const item: OutboxItem = {
  id: '01900000-0000-7000-8000-000000000057', key: 'code:repo', computerId: 'original', text: 'Withdrawn text', createdAt: 0,
};
const account = 'original-account';
const recoveryKey = queuedCodeEditKey(item.computerId, item.key);

function fixture() {
  const files = new Map<string, string>();
  let failDraft = false, failOutbox = false;
  const disk: CommittedFileOperations = {
    exists: async path => files.has(path),
    read: async path => files.get(path)!,
    write: async (path, contents) => { files.set(path, contents); },
    async move(from, to) {
      files.delete(to); // iOS replaces by removing the previous destination.
      if (from.endsWith('.pending') && ((failDraft && to.startsWith('drafts:')) || (failOutbox && to.startsWith('outbox:'))))
        throw new Error('Injected write failure');
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    remove: async path => { files.delete(path); },
  };
  return {
    failDraft(value: boolean) { failDraft = value; },
    failOutbox(value: boolean) { failOutbox = value; },
    async open(owner = account) {
      const outbox = createStore(storedOutbox(fileOutbox(name => `outbox:${name}`, disk)));
      const drafts = createStore(storedComputerDrafts({
        async read(name) {
          const value = files.get(`drafts:${name}`) ?? files.get(`drafts:${name}.previous`);
          return value ? JSON.parse(value) : {};
        },
        write: (name, value) => replaceCommittedFile(`drafts:${name}`, JSON.stringify(value), disk),
      }));
      await Promise.all([outbox.getState().activate(owner), drafts.getState().activate(owner)]);
      return { outbox, drafts };
    },
  };
}

test('a committed withdrawal survives restart and failed draft installation without sending', async t => {
  const f = fixture();
  let { outbox, drafts } = await f.open();
  await outbox.getState().add(item);
  await outbox.getState().takeUnsent(item.id, item.key, item.computerId, () => true);
  assert.deepEqual(drafts.getState().drafts, {});
  ({ outbox, drafts } = await f.open()); // process dies after the withdrawal commit
  const saved = outbox.getState().edits[0]!;
  assert.equal(saved.text, item.text);
  let dispatches = 0;
  const runner = new OutboxRunner({
    items: () => outbox.getState().items, add: outbox.getState().add,
    patch: outbox.getState().patch, remove: outbox.getState().remove,
    ready: () => ({ ready: true }),
    attempt: async () => { dispatches++; return { state: 'accepted' }; },
  });
  t.after(() => runner.stop());
  runner.kick();
  assert.equal(dispatches, 0);
  await outbox.getState().remove(item.id); // a late runner settlement cannot remove the recovery
  assert.deepEqual(outbox.getState().edits, [saved]);
  const other = await f.open('other-account');
  assert.deepEqual(other.outbox.getState().edits, []);
  assert.deepEqual(other.drafts.getState().drafts, {});
  assert.equal(await transferQueuedCodeEdit(saved, outbox.getState(), drafts.getState(), () => false), false);

  f.failDraft(true);
  await assert.rejects(transferQueuedCodeEdit(saved, outbox.getState(), drafts.getState(), () => true), /Injected write failure/);
  ({ outbox, drafts } = await f.open());
  assert.deepEqual(outbox.getState().items, []);
  assert.deepEqual(outbox.getState().edits, [saved]);
  assert.deepEqual(drafts.getState().drafts, {});
  f.failDraft(false);
  drafts.getState().put(item.key, { text: 'Later edit' });
  assert.equal(await transferQueuedCodeEdit(outbox.getState().edits[0]!, outbox.getState(), drafts.getState(), () => true), true);
  ({ outbox, drafts } = await f.open());
  assert.deepEqual(outbox.getState().edits, []);
  drafts.getState().restoreCodeDraft(item.key, recoveryKey);
  assert.equal(drafts.getState().drafts[item.key]?.text, 'Later edit');
  assert.equal(drafts.getState().drafts[recoveryKey]?.text, item.text);
  drafts.getState().put(item.key, { text: '' });
  drafts.getState().restoreCodeDraft(item.key, recoveryKey);
  await drafts.getState().activate(account); // wait for the same-file promotion to commit
  assert.equal(drafts.getState().drafts[item.key]?.text, item.text);
  assert.equal(drafts.getState().drafts[recoveryKey], undefined);
});

test('restart after a draft commit and failed outbox acknowledgment resumes without a second copy', async () => {
  const f = fixture();
  let { outbox, drafts } = await f.open();
  await outbox.getState().add(item);
  const edit = await outbox.getState().takeUnsent(item.id, item.key, item.computerId, () => true);
  f.failOutbox(true);
  await assert.rejects(transferQueuedCodeEdit(edit, outbox.getState(), drafts.getState(), () => true), /Could not save/);
  ({ outbox, drafts } = await f.open());
  assert.equal(outbox.getState().edits.length, 1);
  assert.equal(drafts.getState().drafts[item.key], undefined);
  assert.equal(drafts.getState().drafts[recoveryKey]?.outboxEditId, item.id);
  f.failOutbox(false);
  f.failDraft(true); // the durable staged draft already proves this transfer
  assert.equal(await transferQueuedCodeEdit(outbox.getState().edits[0]!, outbox.getState(), drafts.getState(), () => true), true);
  ({ outbox, drafts } = await f.open());
  assert.deepEqual(outbox.getState().edits, []);
  assert.equal(drafts.getState().drafts[recoveryKey]?.text, item.text);
  drafts.getState().restoreCodeDraft(item.key, recoveryKey);
  await drafts.getState().activate(account); // the same-file promotion failed, so the staged copy survives
  assert.equal(drafts.getState().drafts[item.key], undefined);
  assert.equal(drafts.getState().drafts[recoveryKey]?.text, item.text);
});
