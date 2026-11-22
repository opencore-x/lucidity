import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RuntimeStore } from '../runtimeStore.js';
import { WorktreePlans } from './worktreePlan.js';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'plan-'));
  const store = new RuntimeStore(join(dir, 'store.sqlite'));
  const plans = new WorktreePlans(store);
  const create = { mutationId: randomUUID(), revision: 0, title: 'Ship the change', upsert: [{ id: 'build', text: 'Implement' }, { id: 'verify', text: 'Verify' }] };
  return { dir, store, plans, create, close() { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}
test('plan creation is opt-in, durable, isolated and survives duplicate delivery', () => {
  const f = fixture();
  try {
    assert.equal(f.plans.read('a'), null);
    assert.throws(() => f.plans.update('a', f.create, 'agent'), /explicit human/);
    const plan = f.plans.update('a', f.create, 'agent', true);
    assert.equal(plan.revision, 1);
    assert.deepEqual(f.plans.update('a', f.create, 'agent', true), plan);
    assert.throws(() => f.plans.update('a', { ...f.create, title: 'Different' }, 'agent', true), /mutationId/);
    assert.equal(new WorktreePlans(f.store).read('a')?.items.length, 2);
    assert.equal(f.plans.read('b'), null);
    assert.equal(f.plans.read('a:cleared'), null);
  } finally { f.close(); }
});
test('milestone patches retain other items; stale updates cannot overwrite manual changes', () => {
  const f = fixture();
  try {
    f.plans.update('a', f.create, 'agent', true);
    const update = { mutationId: randomUUID(), revision: 1, upsert: [{ id: 'build', status: 'complete', evidence: 'Commit abc, focused tests passed.' }, { id: 'verify', status: 'working' }] };
    const next = f.plans.update('a', update, 'agent');
    assert.equal(next.items[0]?.text, 'Implement');
    assert.equal(next.items[1]?.status, 'working');
    f.plans.update('a', { mutationId: randomUUID(), revision: 2, upsert: [{ id: 'verify', text: 'Test narrow width' }] }, 'you');
    assert.throws(() => f.plans.update('a', { mutationId: randomUUID(), revision: 2, remove: ['verify'] }, 'agent'), /Plan changed/);
    assert.equal(f.plans.update('a', update, 'agent').revision, 3, 'retry returns current state without replaying the older write');
    assert.equal(f.plans.read('a')?.items[1]?.text, 'Test narrow width');
  } finally { f.close(); }
});
test('invalid completion, duplicate IDs and incomplete ordering never partially save', () => {
  const f = fixture();
  try {
    f.plans.update('a', f.create, 'agent', true);
    for (const patch of [
      { upsert: [{ id: 'build', status: 'complete' }] },
      { upsert: [{ id: 'build', status: 'working' }, { id: 'verify', status: 'working' }] },
      { upsert: [{ id: 'build' }, { id: 'build' }] }, { order: ['verify'] },
      { remove: ['missing'] }, { remove: ['build', 'verify'] },
    ]) {
      assert.throws(() => f.plans.update('a', { mutationId: randomUUID(), revision: 1, ...patch }, 'agent'));
      assert.equal(f.plans.read('a')?.revision, 1);
    }
    const next = f.plans.update('a', { mutationId: randomUUID(), revision: 1, upsert: [{ id: 'build', status: 'complete' }] }, 'you');
    assert.equal(next.items[0]?.evidence, 'Marked complete by you.');
    const reopened = f.plans.update('a', { mutationId: randomUUID(), revision: 2, upsert: [{ id: 'build', status: 'planned' }] }, 'you');
    assert.equal(reopened.items[0]?.evidence, undefined);
  } finally { f.close(); }
});
test('retirement preserves items, needs opt-in to resume, and hidden conversations cannot leak', () => {
  const f = fixture();
  try {
    f.plans.update('a', f.create, 'agent', true);
    f.plans.update('a', { mutationId: randomUUID(), revision: 1, retired: true }, 'you');
    assert.equal(f.plans.read('a')?.items.length, 2);
    assert.throws(() => f.plans.update('a', { mutationId: randomUUID(), revision: 2, retired: false }, 'agent'), /explicit human/);
    f.store.set('memory-hidden-conversations', 'a', true);
    assert.equal(f.plans.read('a'), null);
    assert.throws(() => f.plans.update('a', { mutationId: randomUUID(), revision: 2, retired: false }, 'you'), /unavailable/);
  } finally { f.close(); }
});
test('a failed durable save has no acknowledgement and can be retried', () => {
  const f = fixture();
  try {
    let fail = true;
    const plans = new WorktreePlans({ get: f.store.get.bind(f.store), set: (...args) => { if (fail) throw new Error('Disk full'); f.store.set(...args); } });
    assert.throws(() => plans.update('a', f.create, 'agent', true), /Disk full/);
    assert.equal(plans.read('a'), null);
    fail = false;
    assert.equal(plans.update('a', f.create, 'agent', true).revision, 1);
  } finally { f.close(); }
});
