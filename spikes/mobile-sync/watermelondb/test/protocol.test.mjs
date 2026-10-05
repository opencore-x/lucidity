import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PilotBackend } from '../src/backend.mjs';
import { seed, taskId, projectId } from '../src/fixtures.mjs';
const changes = values => ({ tasks: { created: [], updated: values, deleted: [] } });
test('custom cursor is ordered by commit and conflict failures roll back the batch', async () => {
  const backend = new PilotBackend();
  try {
    await backend.init(); await backend.reset(); await seed(backend, 1000);
    const before = await backend.pull('owner', { schemaVersion: 1 });
    const original = (await backend.pool.query('SELECT raw FROM records WHERE id=$1', [taskId(0)])).rows[0].raw;
    let release, entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const writing = backend.transaction(async db => {
      await backend.put(db, 'tasks', { ...original, title: 'Committed after cursor request starts' }, projectId);
      entered(); await gate;
    });
    await ready;
    const pulling = backend.pull('owner', { lastPulledAt: before.timestamp, schemaVersion: 1 });
    release(); await writing;
    const after = await pulling;
    assert(after.timestamp > before.timestamp);
    assert.equal(after.changes.tasks.updated.find(row => row.id === original.id).title, 'Committed after cursor request starts');
    const later = await backend.pull('owner', { lastPulledAt: after.timestamp, schemaVersion: 1 });
    assert.equal(later.changes.tasks.updated.length, 0);
    const other = (await backend.pool.query('SELECT raw FROM records WHERE id=$1', [taskId(4)])).rows[0].raw;
    await assert.rejects(backend.push('owner', { changes: changes([{ ...other, title: 'Must roll back' }, { ...original, title: 'Stale write' }]), lastPulledAt: before.timestamp }), error => error.status === 409);
    assert.equal((await backend.pool.query('SELECT raw FROM records WHERE id=$1', [other.id])).rows[0].raw.title, other.title);
    const invalidOccurrence = await backend.push('owner', { changes: { completions: { created: [{ id: 'future-occurrence', task_id: taskId(2), occurrence: 2 }], updated: [], deleted: [] } }, lastPulledAt: after.timestamp });
    assert.deepEqual(invalidOccurrence.experimentalRejectedIds.completions, ['future-occurrence']);
    assert.equal((await backend.pool.query('SELECT count(*)::int AS n FROM occurrence_receipts')).rows[0].n, 0);
    const outsider = await backend.push('outsider', { changes: changes([{ ...original, title: 'Cross-account write' }]), lastPulledAt: after.timestamp });
    assert.deepEqual(outsider.experimentalRejectedIds.tasks, [original.id]);
    assert.equal((await backend.pull('outsider', { schemaVersion: 1 })).changes.tasks.updated.length, 0);
  } finally { await backend.stop(); }
});
