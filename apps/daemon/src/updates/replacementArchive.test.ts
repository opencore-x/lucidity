import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
// @ts-expect-error Node 22 runtime API; repository types target Node 20.
import { DatabaseSync } from 'node:sqlite';
import { openReplacementHelper, type ReplacementDriver, type RollbackDriver } from './replacementHelper.js';
import { privateControlFixture } from './__fixtures__/privateControlDirectory.js';

const supported = process.platform === 'darwin' || process.platform === 'win32';
const request = () => ({ id: randomUUID(), installation: 'archive-fixture', requestHash: 'a'.repeat(64) });
const noop = async () => {};
const forward: ReplacementDriver = { drain: noop, detach: noop, replace: noop, start: noop, verify: noop, resume: noop };
const backward: RollbackDriver = { detach: noop, restore: noop, startPrevious: noop, verifyPrevious: noop, resumePrevious: noop };

for (const rollback of [false, true]) test(`archived ${rollback ? 'rollback' : 'upgrade'} permits a fresh intent but never replays old effects`, { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t), first = request(), next = request();
  const helper = await openReplacementHelper(directory, first);
  try {
    assert.throws(() => helper.archive(), /completed/);
    if (rollback) await helper.rollback(backward); else await helper.run(forward);
    const receipt = helper.archive();
    assert.equal(receipt.phase, rollback ? 'rolled_back' : 'complete');
    assert.deepEqual(helper.archive(), receipt);
    await assert.rejects(helper.run(forward), /archived/);
    await assert.rejects(helper.rollback(backward), /archived/);
  } finally { await helper.close(); }
  await assert.rejects(openReplacementHelper(directory, { ...first, requestHash: 'b'.repeat(64) }), /immutable/);
  await assert.rejects(openReplacementHelper(directory, { ...next, installation: 'another-installation' }), /identity/);
  const fresh = await openReplacementHelper(directory, next);
  try { assert.equal(fresh.read().phase, 'draining'); } finally { await fresh.close(); }
  // Lost archive acknowledgements remain readable even while another intent owns
  // the active slot; they must not delete or advance that new transaction.
  const old = await openReplacementHelper(directory, first);
  try { old.archive(); await assert.rejects(old.run(forward), /archived/); } finally { await old.close(); }
  const resumed = await openReplacementHelper(directory, next);
  try { assert.equal(resumed.read().phase, 'draining'); await resumed.run(forward); resumed.archive(); }
  finally { await resumed.close(); }
  const db = new DatabaseSync(join(directory, 'replacement.sqlite'));
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM replacement_archive').get().n, 2);
    // The old helper's strict schema-1 parser cannot treat this as an empty slot.
    assert.equal(JSON.parse(db.prepare('SELECT value FROM replacement').get().value).schema, 2);
  } finally { db.close(); }
});

test('archive storage failure rolls back both the receipt and active-slot removal', { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t), intent = request();
  const helper = await openReplacementHelper(directory, intent);
  const db = new DatabaseSync(join(directory, 'replacement.sqlite'));
  try {
    await helper.run(forward);
    db.exec("CREATE TRIGGER reject_archive BEFORE UPDATE ON replacement BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END;");
    assert.throws(() => helper.archive(), /fixture write failed/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM replacement_archive').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM replacement').get().n, 1);
    assert.equal(helper.read().phase, 'complete');
    db.exec('DROP TRIGGER reject_archive');
    helper.archive();
  } finally { db.close(); await helper.close(); }
  const reopened = await openReplacementHelper(directory, intent);
  try { assert.equal(reopened.read().phase, 'complete'); await assert.rejects(reopened.run(forward), /archived/); }
  finally { await reopened.close(); }
});

test('archival cannot race active effects or shutdown', { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t);
  const helper = await openReplacementHelper(directory, request());
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const operation = helper.run({ ...forward, drain: () => barrier });
  try {
    assert.throws(() => helper.archive(), /active/);
    const closing = helper.close();
    assert.throws(() => helper.archive(), /closing/);
    release(); await operation; await closing;
    assert.throws(() => helper.archive(), /closing/);
  } finally { release(); await helper.close(); }
});
