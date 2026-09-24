import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import type { Hono } from 'hono';
import { ALICE, BOB, CAROL, as, hasDb, setTestEnv, resetDatabase } from '../test/harness.js';

describe('private requests on task surfaces', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: Hono;
  let db: (typeof import('../lib/db.js'))['db'];
  let s: typeof import('@lucidity/db');
  let projectId: string;
  let privateId: string;
  let childId: string;
  before(async () => {
    setTestEnv();
    db = (await import('../lib/db.js')).db;
    s = await import('@lucidity/db');
    app = (await import('../app.js')).createApp().app;
  });
  beforeEach(async () => {
    await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> });
    const orgId = uuidv7(); projectId = uuidv7(); privateId = uuidv7(); childId = uuidv7();
    await db.insert(s.organizations).values({ id: orgId, name: 'Team', handle: 'privacy-team', createdBy: ALICE.id, inviteToken: 'privacy-test' });
    for (const [user, role] of [[ALICE, 'owner'], [BOB, 'member'], [CAROL, 'admin']] as const)
      await db.insert(s.organizationMembers).values({ id: uuidv7(), organizationId: orgId, userId: user.id, role });
    await db.insert(s.projects).values({ id: projectId, userId: ALICE.id, organizationId: orgId, name: 'Procurement', key: 'PROC', visibility: 'public' });
    await db.insert(s.tasks).values([
      { id: privateId, userId: ALICE.id, projectId, title: 'Confidential therapy claim', taskNumber: 1 },
      { id: uuidv7(), userId: ALICE.id, projectId, title: 'Office paper', taskNumber: 2 },
    ]);
    await db.insert(s.tasks).values({ id: childId, userId: ALICE.id, projectId, parentTaskId: privateId, title: 'Confidential receipt' });
    await db.insert(s.requests).values({ id: uuidv7(), taskId: privateId, organizationId: orgId, isPrivate: true });
  });

  test('members cannot enumerate, read, search, mutate, or comment on private requests or children', async () => {
    const bob = as(app, BOB);
    for (const path of ['/api/tasks', '/api/search?q=Confidential', '/api/tasks/unreviewed']) {
      const response = await bob('GET', path);
      assert.equal(response.status, 200, path);
      assert.ok(!JSON.stringify(response.body).includes('Confidential'), path);
    }
    assert.equal((await bob('GET', '/api/tasks/by-identifier/PROC-1')).status, 404);
    for (const id of [privateId, childId]) {
      assert.equal((await bob('GET', `/api/tasks/${id}`)).status, 404);
      assert.equal((await bob('PATCH', `/api/tasks/${id}`, { title: 'Changed' })).status, 404);
      assert.equal((await bob('GET', `/api/tasks/${id}/comments`)).status, 404);
    }
    const counts = await bob('GET', '/api/tasks/counts-by-project');
    assert.equal(counts.body.find((row: { projectId: string }) => row.projectId === projectId).total, 1);
  });

  test('creator, assignee and active org admins retain access; anonymous links exclude private content', async () => {
    for (const actor of [ALICE, CAROL])
      assert.equal((await as(app, actor)('GET', `/api/tasks/${privateId}`)).status, 200);
    await db.update(s.tasks).set({ assigneeId: BOB.id }).where(s.eq(s.tasks.id, privateId));
    assert.equal((await as(app, BOB)('GET', `/api/tasks/${childId}`)).status, 200);
    const publicResponse = await app.request(`/api/public/projects/${projectId}`);
    assert.equal(publicResponse.status, 200);
    assert.ok(!(await publicResponse.text()).includes('Confidential'));
  });
});
