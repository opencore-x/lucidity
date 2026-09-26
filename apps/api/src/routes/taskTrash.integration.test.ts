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
});
