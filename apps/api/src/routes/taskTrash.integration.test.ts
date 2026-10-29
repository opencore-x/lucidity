import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

describe('task Trash and retention', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, carol: ReturnType<typeof as>;
  let projectId: string, taskId: string;
  const create = async (title: string, parentTaskId?: string) => {
    const response = await alice('POST', '/api/tasks', { title, projectId, parentTaskId });
    assert.equal(response.status, 201);
    return response.body;
  };
  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js');
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    const app = createApp().app;
    alice = as(app, ALICE); bob = as(app, BOB); carol = as(app, CAROL);
    projectId = (await alice('POST', '/api/projects', { name: 'Trash tests', key: 'TRSH' })).body.id;
    await alice('POST', `/api/projects/${projectId}/members`, { identifier: '@bob', access: 'edit' });
    taskId = (await create('Original task')).id;
  });
  test('deletion hides content on normal surfaces and restore preserves ID, comments, number and history', async () => {
    const original = (await alice('GET', `/api/tasks/${taskId}`)).body;
    await alice('POST', `/api/tasks/${taskId}/comments`, { content: 'Keep my context', source: 'user' });
    assert.equal((await bob('DELETE', `/api/tasks/${taskId}`)).status, 204);
    for (const path of [`/api/tasks/${taskId}`, `/api/tasks/${taskId}/comments`, `/api/tasks/${taskId}/activity`]) {
      assert.equal((await alice('GET', path)).status, 404, path);
    }
    assert.equal((await alice('GET', '/api/tasks')).body.tasks.length, 0);
    assert.equal((await alice('GET', '/api/search?q=Original')).body.tasks.length, 0);
    const { findPlanningTasks } = await import('../lib/planningTasks.js');
    assert.deepEqual(await findPlanningTasks(ALICE.id, 'Original'), []);
    assert.equal((await alice('PATCH', `/api/tasks/${taskId}`, { title: 'Late edit' })).status, 404);
    assert.equal((await alice('GET', '/api/tasks/trash')).body.tasks[0].deletedBy, BOB.id);
    assert.equal((await carol('GET', '/api/tasks/trash')).body.tasks.length, 0);
    assert.equal((await carol('POST', `/api/tasks/${taskId}/restore`)).status, 403);
    const restored = await bob('POST', `/api/tasks/${taskId}/restore`);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.task.id, taskId);
    assert.equal(restored.body.task.taskNumber, original.taskNumber);
    assert.equal((await alice('GET', `/api/tasks/${taskId}/comments`)).body[0].content, 'Keep my context');
    assert.deepEqual((await alice('GET', `/api/tasks/${taskId}/activity`)).body.events.map((e: any) => e.type),
      ['restored', 'deleted', 'created']);
    const next = await create('Next task');
    assert.equal(next.taskNumber, original.taskNumber + 1);
    assert.deepEqual((await bob('POST', `/api/tasks/${taskId}/restore`)).body.restoredIds, []);
  });
  test('restores only the same deletion batch, and requires the parent first', async () => {
    const earlier = await create('Previously deleted', taskId);
    const child = await create('Child', taskId);
    const grandchild = await create('Grandchild', child.id);
    await alice('DELETE', `/api/tasks/${earlier.id}`);
    await bob('DELETE', `/api/tasks/${taskId}`);
    assert.equal((await alice('POST', `/api/tasks/${child.id}/restore`)).status, 409);
    const restored = await alice('POST', `/api/tasks/${taskId}/restore`);
    assert.equal(restored.status, 200);
    assert.deepEqual(new Set(restored.body.restoredIds), new Set([taskId, child.id, grandchild.id]));
    assert.equal((await alice('GET', `/api/tasks/${earlier.id}`)).status, 404);
    assert.equal((await alice('GET', '/api/tasks/trash')).body.tasks.length, 1);
  });
  test('read-only collaborators cannot list Trash or restore tasks', async () => {
    await alice('POST', `/api/projects/${projectId}/members`, { identifier: '@carol', access: 'view' });
    await alice('DELETE', `/api/tasks/${taskId}`);
    assert.equal((await carol('GET', '/api/tasks/trash')).body.tasks.length, 0);
    assert.equal((await carol('POST', `/api/tasks/${taskId}/restore`)).status, 403);
  });
  test('trashed tasks reject new children and survive milestone removal', async () => {
    const milestone = await alice('POST', '/api/milestones', { name: 'Milestone', projectId });
    assert.equal(milestone.status, 201);
    await alice('PATCH', `/api/tasks/${taskId}`, { milestoneId: milestone.body.id });
    await alice('DELETE', `/api/tasks/${taskId}`);
    assert.equal((await alice('POST', '/api/tasks', { title: 'Late child', projectId, parentTaskId: taskId })).status, 404);
    assert.equal((await alice('DELETE', `/api/milestones/${milestone.body.id}`)).status, 204);
    const restored = await alice('POST', `/api/tasks/${taskId}/restore`);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.task.milestoneId, null);
  });
  test('retention purges expired content, reserves identity and preserves newer Trash', async () => {
    const { db } = await import('../lib/db.js');
    const { sql } = await import('@lucidity/db');
    const { withTaskActorBatch } = await import('../lib/taskActivity.js');
    const { purgeExpiredTasks } = await import('../lib/taskTrash.js');
    const current = await create('Recent deletion');
    await alice('POST', `/api/tasks/${taskId}/comments`, { content: 'Remove after retention' });
    await alice('DELETE', `/api/tasks/${taskId}`);
    await alice('DELETE', `/api/tasks/${current.id}`);
    await withTaskActorBatch({ userId: ALICE.id, kind: 'human' }, (database) => [
      database.execute(sql`SELECT set_config('lucidity.task_lifecycle', 'restore', true)`),
      database.execute(sql`UPDATE tasks SET deleted_at = now() - interval '31 days' WHERE id = ${taskId}`),
    ]);
    assert.equal((await alice('POST', `/api/tasks/${taskId}/restore`)).status, 410);
    assert.equal(await purgeExpiredTasks(), 1);
    assert.equal(await purgeExpiredTasks(), 0);
    const counts = await db.execute(sql`SELECT
      (SELECT count(*) FROM tasks WHERE id = ${taskId}) AS tasks,
      (SELECT count(*) FROM comments WHERE task_id = ${taskId}) AS comments,
      (SELECT count(*) FROM task_events WHERE task_id = ${taskId}) AS events,
      (SELECT count(*) FROM task_tombstones WHERE task_id = ${taskId}) AS tombstones`);
    assert.deepEqual(counts.rows[0], { tasks: '0', comments: '0', events: '0', tombstones: '1' });
    assert.equal((await alice('GET', '/api/tasks/trash')).body.tasks[0].id, current.id);
    assert.equal((await alice('POST', `/api/tasks/${taskId}/restore`)).status, 404);
    assert.equal((await create('After purging')).taskNumber, current.taskNumber + 1);
  });
  const permanent = (id: string, deletionBatchId: string, caller = alice) =>
    caller('DELETE', `/api/tasks/${id}/permanent`, { deletionBatchId });
  const batch = async (id: string) => (await alice('GET', '/api/tasks/trash')).body.tasks.find((t: any) => t.id === id).deletionBatchId;

  test('permanent deletion removes the whole trashed tree, content and sync rows but reserves every identity', async () => {
    const child = await create('Earlier deletion', taskId);
    await alice('POST', `/api/tasks/${child.id}/comments`, { content: 'Private context' });
    await alice('DELETE', `/api/tasks/${child.id}`);
    await alice('DELETE', `/api/tasks/${taskId}`);
    const response = await permanent(taskId, await batch(taskId), bob);
    assert.equal(response.status, 200);
    assert.deepEqual(new Set(response.body.deletedIds), new Set([taskId, child.id]));
    const { db } = await import('../lib/db.js');
    const { sql } = await import('@lucidity/db');
    const counts = await db.execute(sql`SELECT
      (SELECT count(*) FROM tasks) AS tasks,
      (SELECT count(*) FROM comments) AS comments,
      (SELECT count(*) FROM task_events) AS events,
      (SELECT count(*) FROM task_sync_tasks) AS sync,
      (SELECT count(*) FROM task_tombstones) AS tombstones,
      (SELECT count(*) FROM task_identifiers) AS identifiers`);
    assert.deepEqual(counts.rows[0], { tasks: '0', comments: '0', events: '0', sync: '0', tombstones: '2', identifiers: '2' });
    assert.equal((await alice('POST', `/api/tasks/${taskId}/restore`)).status, 404);
    assert.equal((await create('Next number')).taskNumber, child.taskNumber + 1);
  });

  test('permanent deletion requires a current confirmation and write access', async () => {
    assert.equal((await alice('DELETE', `/api/tasks/${taskId}/permanent`, {})).status, 400);
    await alice('DELETE', `/api/tasks/${taskId}`);
    const first = await batch(taskId);
    await alice('POST', `/api/projects/${projectId}/members`, { identifier: '@carol', access: 'view' });
    assert.equal((await permanent(taskId, first, carol)).status, 403);
    await alice('POST', `/api/tasks/${taskId}/restore`);
    assert.equal((await permanent(taskId, first)).status, 409);
    await alice('DELETE', `/api/tasks/${taskId}`);
    assert.equal((await permanent(taskId, first)).status, 409);
    assert.equal((await permanent(taskId, await batch(taskId))).status, 200);
  });

  test('permanent deletion checks inaccessible trashed descendants before removing anything', async () => {
    const child = await create('Other project child', taskId);
    const other = (await alice('POST', '/api/projects', { name: 'Private project', key: 'PRIV' })).body;
    const { db } = await import('../lib/db.js');
    const { sql } = await import('@lucidity/db');
    // Moving a parent leaves a previously trashed child in its original project.
    await alice('DELETE', `/api/tasks/${child.id}`);
    await db.execute(sql`UPDATE tasks SET project_id = ${other.id}, task_number = 1 WHERE id = ${taskId}`);
    await alice('POST', `/api/projects/${other.id}/members`, { identifier: '@bob', access: 'edit' });
    await db.execute(sql`DELETE FROM project_members WHERE project_id = ${projectId} AND user_id = ${BOB.id}`);
    await alice('DELETE', `/api/tasks/${taskId}`);
    assert.equal((await permanent(taskId, await batch(taskId), bob)).status, 403);
    assert.equal((await alice('GET', '/api/tasks/trash')).body.tasks.length, 2);
    assert.equal((await permanent(taskId, await batch(taskId))).status, 200);
  });

  test('private-request descendants cannot be purged through a writable parent', async () => {
    const child = await create('Private request', taskId);
    const { db } = await import('../lib/db.js');
    const s = await import('@lucidity/db');
    const { uuidv7 } = await import('uuidv7');
    const orgId = uuidv7();
    await db.insert(s.organizations).values({ id: orgId, name: 'Private requests', handle: 'trash-privacy', createdBy: ALICE.id, inviteToken: 'trash-privacy' });
    await db.insert(s.requests).values({ id: uuidv7(), taskId: child.id, organizationId: orgId, isPrivate: true });
    await alice('DELETE', `/api/tasks/${taskId}`);
    assert.equal((await permanent(taskId, await batch(taskId), bob)).status, 403);
    assert.equal((await alice('GET', '/api/tasks/trash')).body.tasks.length, 2);
    assert.equal((await permanent(taskId, await batch(taskId))).status, 200);
  });

  test('restore and permanent delete serialize without resurrecting purged content', async () => {
    await alice('DELETE', `/api/tasks/${taskId}`);
    const deletionBatchId = await batch(taskId);
    const [restored, removed] = await Promise.all([
      alice('POST', `/api/tasks/${taskId}/restore`), permanent(taskId, deletionBatchId),
    ]);
    if (removed.status === 200) {
      assert.equal(restored.status, 404);
      assert.equal((await alice('GET', `/api/tasks/${taskId}`)).status, 404);
    } else {
      assert.equal(removed.status, 409);
      assert.equal(restored.status, 200);
      assert.equal(restored.body.task.id, taskId);
      assert.ok(restored.body.tasks.every((task: any) => task?.id));
      assert.equal((await alice('GET', `/api/tasks/${taskId}`)).status, 200);
    }
  });

  test('retention includes the exact 30-day boundary and never expires completed tasks', async () => {
    const complete = await create('Completed indefinitely');
    await alice('PATCH', `/api/tasks/${complete.id}`, { status: 'completed' });
    await alice('DELETE', `/api/tasks/${taskId}`);
    const { db, withDatabaseTransaction } = await import('../lib/db.js');
    const { sql } = await import('@lucidity/db');
    const { purgeExpiredTasks } = await import('../lib/taskTrash.js');
    await withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT set_config('lucidity.task_lifecycle', 'restore', true)`);
      await db.execute(sql`UPDATE tasks SET deleted_at = now() - interval '30 days' + interval '1 millisecond' WHERE id = ${taskId}`);
      assert.equal(await purgeExpiredTasks(), 0);
      await db.execute(sql`UPDATE tasks SET deleted_at = now() - interval '30 days' WHERE id = ${taskId}`);
      assert.equal(await purgeExpiredTasks(), 1);
    });
    assert.equal((await alice('GET', `/api/tasks/${complete.id}`)).body.status, 'completed');
  });

});
