import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';

describe('task transfers and identifier namespaces', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>;
  let from: any, to: any;
  const create = async (title: string, parentTaskId?: string) => {
    const res = await alice('POST', '/api/tasks', { title, projectId: from.id, parentTaskId });
    assert.equal(res.status, 201); return res.body;
  };
  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js');
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    const app = createApp().app; alice = as(app, ALICE); bob = as(app, BOB);
    from = (await alice('POST', '/api/projects', { name: 'Source' })).body;
    to = (await alice('POST', '/api/projects', { name: 'Destination' })).body;
  });
  test('moving a tree allocates fresh numbers for every task and redirects every original identifier', async () => {
    const root = await create('Root'); const child = await create('Child', root.id);
    const leaf = await create('Leaf', child.id);
    await alice('POST', '/api/tasks', { title: 'Already here', projectId: to.id });
    const move = await alice('PATCH', `/api/tasks/${root.id}`, { projectId: to.id });
    assert.equal(move.status, 200);
    for (const [index, original] of [root, child, leaf].entries()) {
      const task = (await alice('GET', `/api/tasks/${original.id}`)).body;
      assert.equal(task.projectId, to.id); assert.equal(task.taskNumber, index + 2);
      assert.ok(task.previousIdentifiers.includes(`${from.key}-${original.taskNumber}`));
      const resolved = await alice('GET', `/api/tasks/by-identifier/${from.key}-${original.taskNumber}?project_id=${from.id}`);
      assert.equal(resolved.status, 200); assert.equal(resolved.body.task.id, original.id);
      assert.equal(resolved.body.identifier, `${to.key}-${index + 2}`);
    }
    assert.equal((await create('Next in source')).taskNumber, 4);
    await alice('PATCH', `/api/projects/${from.id}`, { key: 'ORIG' });
    assert.equal((await alice('GET', `/api/tasks/by-identifier/ORIG-2?project_id=${from.id}`)).body.task.id, child.id);
  });
  test('moving a child detaches it, and independently trashed children restore in their original project', async () => {
    const root = await create('Root'); const deleted = await create('Deleted earlier', root.id);
    const moved = await create('Move separately', root.id);
    await alice('DELETE', `/api/tasks/${deleted.id}`);
    const childMove = await alice('PATCH', `/api/tasks/${moved.id}`, { projectId: to.id });
    assert.equal(childMove.body.parentTaskId, null);
    await alice('PATCH', `/api/tasks/${root.id}`, { projectId: to.id });
    const restored = await alice('POST', `/api/tasks/${deleted.id}/restore`);
    assert.equal(restored.status, 200); assert.equal(restored.body.task.projectId, from.id);
    assert.equal(restored.body.task.parentTaskId, null);
  });
  test('duplicate keys across owners are explicit ambiguity, and source project disambiguates', async () => {
    const own = await create('Alice source task');
    const theirs = (await bob('POST', '/api/projects', { name: 'Source' })).body;
    assert.equal(theirs.key, from.key);
    const other = (await bob('POST', '/api/tasks', { title: 'Bob source task', projectId: theirs.id })).body;
    assert.equal((await alice('GET', `/api/tasks/by-identifier/${from.key}-1`)).body.task.id, own.id);
    await bob('POST', `/api/projects/${theirs.id}/members`, { identifier: '@alice', access: 'view' });
    assert.equal((await alice('GET', `/api/tasks/by-identifier/${from.key}-1`)).status, 409);
    assert.equal((await alice('GET', `/api/tasks/by-identifier/${from.key}-1?project_id=${from.id}`)).body.task.id, own.id);
    assert.equal((await alice('GET', `/api/tasks/by-identifier/${from.key}-1?project_id=${theirs.id}`)).body.task.id, other.id);
  });
  test('concurrent moves preserve aliases and leave the whole tree in one project', async () => {
    const root = await create('Root'); const child = await create('Child', root.id);
    const third = (await alice('POST', '/api/projects', { name: 'Third' })).body;
    const results = await Promise.all([to, third].map((project) => alice('PATCH', `/api/tasks/${root.id}`, { projectId: project.id })));
    assert.ok(results.every((r) => r.status === 200));
    const finalRoot = (await alice('GET', `/api/tasks/${root.id}`)).body;
    const finalChild = (await alice('GET', `/api/tasks/${child.id}`)).body;
    assert.equal(finalRoot.projectId, finalChild.projectId);
    assert.notEqual(finalRoot.taskNumber, finalChild.taskNumber);
    assert.equal(finalRoot.previousIdentifiers.length, 2);
    for (const original of [root, child]) {
      assert.equal((await alice('GET', `/api/tasks/by-identifier/${from.key}-${original.taskNumber}`)).body.task.id, original.id);
    }
  });
});
