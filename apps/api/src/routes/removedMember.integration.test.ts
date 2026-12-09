import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { uuidv7 } from 'uuidv7';
import { taskSyncRequest, type TaskSyncAction } from '@lucidity/shared';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL, type TestUser } from '../test/harness.js';

type Request = ReturnType<typeof as>;

// Bob creates an organization project, becoming its `projects.user_id`, and is
// then removed. The creator rule used to let that account straight back in.
describe('a removed organization member', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: ReturnType<typeof import('../app.js').createApp>['app'];
  let db: typeof import('../lib/db.js').db;
  let alice: Request, bob: Request;
  let org: string;
  /** Created by Bob inside the org. */
  let mine: Fixture;
  /** Created by Alice inside the org, shared with Bob as an explicit editor. */
  let shared: Fixture;
  let personal: Fixture;

  type Fixture = { project: string; task: string; comment: string; milestone: string; session: string };

  const ok = async (response: ReturnType<Request>) => {
    const { status, body } = await response;
    assert.ok(status >= 200 && status < 300, `setup failed: ${status} ${JSON.stringify(body)}`);
    return body;
  };

  const fixture = async (owner: Request, name: string, organizationId?: string): Promise<Fixture> => {
    const project = (await ok(owner('POST', '/api/projects', { name, organizationId }))).id;
    const task = (await ok(owner('POST', '/api/tasks', { title: `${name} needle`, projectId: project }))).id;
    const milestone = (await ok(owner('POST', '/api/milestones', { name, projectId: project }))).id;
    return { project, task, milestone, comment: '', session: '' };
  };

  /** Bob's own comment and finished timer, so "edit your own" paths have a target. */
  const touch = async (item: Fixture) => {
    item.comment = (await ok(bob('POST', `/api/tasks/${item.task}/comments`, { content: 'needle note' }))).id;
    item.session = (await ok(bob('POST', `/api/tasks/${item.task}/timer/start`, {}))).id;
    await ok(bob('POST', `/api/tasks/${item.task}/timer/stop`));
  };

  const suspend = () => ok(alice('POST', `/api/organizations/${org}/members/${BOB.id}/suspend`, {}));

  beforeEach(async () => {
    setTestEnv();
    db = (await import('../lib/db.js')).db;
    await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> });
    app = (await import('../app.js')).createApp().app;
    alice = as(app, ALICE);
    bob = as(app, BOB);
    org = (await ok(alice('POST', '/api/organizations', { name: 'Acme' }))).id;
    await ok(alice('POST', `/api/organizations/${org}/members`, { identifier: '@bob' }));
    mine = await fixture(bob, 'Bob made this', org);
    shared = await fixture(alice, 'Alice made this', org);
    await ok(alice('POST', `/api/projects/${shared.project}/members`, { identifier: '@bob', access: 'edit' }));
    personal = await fixture(bob, 'Bob personal');
    for (const item of [mine, shared, personal]) await touch(item);
  });

  const refused = async (method: string, path: string, body?: unknown) => {
    const response = await bob(method, path, body);
    assert.ok([403, 404].includes(response.status), `${method} ${path} answered ${response.status}`);
  };

  test('cannot read or change organization projects, whether they created them or were added', async () => {
    await suspend();
    for (const item of [mine, shared]) {
      const project = `/api/projects/${item.project}`;
      const task = `/api/tasks/${item.task}`;
      await refused('GET', project);
      await refused('PATCH', project, { name: 'Taken' });
      // Moving it back to personal would walk off with the whole project.
      await refused('PATCH', project, { organizationId: null });
      await refused('PATCH', `${project}/visibility`, { visibility: 'public' });
      await refused('GET', `${project}/members`);
      await refused('POST', `${project}/members`, { identifier: '@carol', access: 'edit' });
      await refused('DELETE', project);
      await refused('GET', task);
      await refused('GET', `${task}/assignees`);
      await refused('GET', `${task}/activity`);
      await refused('GET', `${task}/occurrences`);
      await refused('PATCH', task, { title: 'Taken' });
      await refused('PATCH', task, { projectId: personal.project });
      await refused('PATCH', `${task}/complete`, { completed: true });
      await refused('DELETE', task);
      await refused('POST', '/api/tasks', { title: 'Added', projectId: item.project });
      await refused('POST', '/api/tasks', { title: 'Added', parentTaskId: item.task });
      await refused('GET', `${task}/comments`);
      await refused('GET', `${task}/comments/${item.comment}`);
      await refused('GET', `${task}/comment-mentions`);
      await refused('POST', `${task}/comments`, { content: 'Still here' });
      await refused('PATCH', `${task}/comments/${item.comment}`, { content: 'Rewritten' });
      await refused('DELETE', `${task}/comments/${item.comment}`);
      await refused('GET', `${task}/time-sessions`);
      await refused('GET', `${task}/time-total`);
      await refused('POST', `${task}/timer/start`, {});
      await refused('PATCH', `${task}/time-sessions/${item.session}`, { notes: 'Rewritten' });
      await refused('DELETE', `${task}/time-sessions/${item.session}`);
      await refused('GET', `/api/milestones/${item.milestone}`);
      await refused('GET', `/api/milestones/${item.milestone}/progress`);
      await refused('POST', '/api/milestones', { name: 'Added', projectId: item.project });
      await refused('PATCH', `/api/milestones/${item.milestone}`, { name: 'Taken' });
      await refused('DELETE', `/api/milestones/${item.milestone}`);
      const reordered = await bob('PATCH', '/api/tasks/reorder', { taskIds: [item.task] });
      assert.equal(reordered.body.updated, 0);
    }
    // Nothing above landed.
    for (const item of [mine, shared]) {
      const project = (await ok(alice('GET', `/api/projects/${item.project}`)));
      assert.equal(project.organizationId, org);
      assert.notEqual(project.name, 'Taken');
      assert.equal((await ok(alice('GET', `/api/tasks/${item.task}`))).title.includes('needle'), true);
      assert.equal((await ok(alice('GET', `/api/tasks/${item.task}/comments`)))[0].content, 'needle note');
      assert.equal((await ok(alice('GET', `/api/tasks/${item.task}/time-sessions`))).length, 1);
    }
  });

  test('sees none of it in lists and search, and keeps their personal work', async () => {
    await suspend();
    const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();
    assert.deepEqual(ids(await ok(bob('GET', '/api/projects'))), [personal.project]);
    assert.deepEqual(ids((await ok(bob('GET', '/api/tasks?limit=100'))).tasks), [personal.task]);
    assert.deepEqual(ids(await ok(bob('GET', '/api/milestones'))), [personal.milestone]);
    assert.deepEqual(await ok(bob('GET', `/api/milestones?project_id=${mine.project}`)), []);
    const found = await ok(bob('GET', '/api/search?q=needle'));
    assert.deepEqual(ids(found.tasks), [personal.task]);
    assert.deepEqual((await ok(bob('GET', '/api/search?q=made'))).projects, []);
    const counts = JSON.stringify(await ok(bob('GET', '/api/tasks/counts-by-project')));
    assert.ok(!counts.includes(mine.project) && !counts.includes(shared.project));

    await ok(bob('PATCH', `/api/projects/${personal.project}`, { name: 'Still mine' }));
    await ok(bob('PATCH', `/api/tasks/${personal.task}`, { title: 'Still mine' }));
    await ok(bob('PATCH', `/api/tasks/${personal.task}/comments/${personal.comment}`, { content: 'Mine' }));
    await ok(bob('PATCH', `/api/tasks/${personal.task}/time-sessions/${personal.session}`, { notes: 'Mine' }));
  });

  test('cannot write through a queued sync upload', async () => {
    await suspend();
    const upload = async (action: TaskSyncAction, user: TestUser = BOB) => {
      const { path, ...request } = taskSyncRequest({ version: 1, operationId: uuidv7(), action });
      const response = await app.request(path, {
        ...request,
        headers: { ...request.headers, Authorization: `Bearer ${user.key}`, 'Content-Type': 'application/json' },
      });
      return response.status;
    };
    for (const item of [mine, shared]) {
      assert.equal(await upload({ kind: 'update', taskId: item.task, data: { title: 'Offline edit' } }), 403);
      assert.equal(await upload({ kind: 'trash', taskId: item.task }), 403);
      assert.equal(
        await upload({
          kind: 'create',
          data: { id: uuidv7(), title: 'Offline', projectId: item.project, status: 'pending', priority: 500 },
        }),
        403,
      );
      assert.equal(await upload({ kind: 'reorder', taskIds: [item.task] }), 403);
    }
    assert.equal(await upload({ kind: 'update', taskId: personal.task, data: { title: 'Offline edit' } }), 200);
  });

  test('drops out of the download projection that PowerSync replicates', async () => {
    const granted = async () => ({
      projects: (
        await db.execute(`SELECT project_id AS id FROM task_sync_project_access WHERE user_id = '${BOB.id}'`)
      ).rows.map((row) => row.id).sort(),
      tasks: (await db.execute(`SELECT id FROM task_sync_tasks WHERE audience ? '${BOB.id}'`)).rows
        .map((row) => row.id).sort(),
      milestones: (await db.execute(`SELECT id FROM task_sync_milestones WHERE audience ? '${BOB.id}'`)).rows
        .map((row) => row.id).sort(),
    });
    assert.equal((await granted()).projects.length, 3);
    await suspend();
    assert.deepEqual(await granted(), {
      projects: [personal.project],
      tasks: [personal.task],
      milestones: [personal.milestone],
    });
    await ok(alice('POST', `/api/organizations/${org}/members/${BOB.id}/unsuspend`));
    assert.equal((await granted()).projects.length, 3);
    await ok(bob('GET', `/api/tasks/${mine.task}`));
    await ok(bob('PATCH', `/api/tasks/${shared.task}`, { title: 'Back again' }));
  });

  test('cannot be assigned, mentioned, notified or shared back in', async () => {
    await suspend();
    await db.execute('DELETE FROM notifications');
    const task = `/api/tasks/${mine.task}`;
    const offered = await ok(alice('GET', `${task}/assignees`));
    assert.deepEqual(offered.map((person: { id: string }) => person.id), [ALICE.id]);
    assert.equal((await alice('PATCH', task, { assigneeId: BOB.id })).status, 403);
    assert.deepEqual(await ok(alice('GET', `${task}/comment-mentions?q=bob`)), []);
    await ok(alice('POST', `${task}/comments`, { content: '@bob this is private now' }));
    const told = await ok(bob('GET', '/api/notifications'));
    assert.deepEqual(told, []);
    const again = await alice('POST', `/api/projects/${shared.project}/members`, { identifier: '@carol', access: 'view' });
    assert.equal(again.status, 201);
    await ok(alice('DELETE', `/api/projects/${shared.project}/members/${BOB.id}`));
    const readd = await alice('POST', `/api/projects/${shared.project}/members`, { identifier: '@bob', access: 'edit' });
    assert.equal(readd.status, 409);
    assert.match(readd.body.error, /removed from this organization/);
  });

  test('a stalled request they held goes to the admins, not to them', async () => {
    const request = await ok(alice('POST', '/api/requests', {
      organizationId: org, title: 'Needle bearings', assigneeId: BOB.id, isPrivate: false,
    }));
    await ok(bob('POST', `/api/organizations/${org}/leave`));
    await db.execute(`DELETE FROM notifications; UPDATE requests SET updated_at = now() - interval '30 days'`);
    assert.equal((await ok(alice('POST', '/api/requests/sweep-stale'))).swept, 1);
    const told = (await db.execute('SELECT user_id, target_id FROM notifications')).rows;
    assert.deepEqual(told, [{ user_id: ALICE.id, target_id: request.id }]);
  });

  test('cannot move a task out by accepting a suggestion', async () => {
    const proposal = uuidv7();
    await db.execute(`INSERT INTO proposals(id, user_id, kind, payload, summary, confidence, source)
      VALUES ('${proposal}', '${BOB.id}', 'move', '{"taskId":"${mine.task}","projectId":"${personal.project}","projectName":"Mine"}', 'Move it', 1, 'test')`);
    await suspend();
    const accepted = await bob('POST', `/api/proposals/${proposal}/accept`, {});
    assert.equal(accepted.status, 403, JSON.stringify(accepted.body));
    assert.equal((await ok(alice('GET', `/api/tasks/${mine.task}`))).projectId, mine.project);
  });

  test('is refused an emailed invitation, and the invitation stays unused', async () => {
    await suspend();
    const invitation = uuidv7();
    await db.execute(`INSERT INTO invitations(id, organization_id, email, role, token, expires_at)
      VALUES ('${invitation}', '${org}', '${BOB.email}', 'admin', 'removed-token', now() + interval '1 day')`);
    const accepted = await bob('POST', '/api/organizations/invitations/removed-token/accept');
    assert.equal(accepted.status, 403, JSON.stringify(accepted.body));
    assert.match(accepted.body.error, /access to this organization was removed/);
    const [row] = (await db.execute(`SELECT accepted_at, accepted_by FROM invitations WHERE id = '${invitation}'`)).rows;
    assert.deepEqual(row, { accepted_at: null, accepted_by: null });
    await refused('GET', `/api/projects/${mine.project}`);
  });

  test('cannot read or post in the organization standup', async () => {
    const standup = (
      await ok(alice('POST', '/api/standup', { organizationId: org, title: 'Daily', projectIds: [mine.project] }))
    ).id;
    await ok(bob('GET', `/api/standup/${standup}`));
    await suspend();
    await refused('GET', `/api/standup/${standup}`);
    await refused('GET', `/api/standup/${standup}/draft`);
    await refused('POST', `/api/standup/${standup}/messages`, { content: 'Still posting' });
    const later = (
      await ok(alice('POST', '/api/standup', { organizationId: org, title: 'Later', projectIds: [mine.project] }))
    ).id;
    const seeded = (
      await db.execute(`SELECT user_id FROM conversation_participants WHERE conversation_id = '${later}'`)
    ).rows.map((row) => row.user_id);
    assert.deepEqual(seeded, [ALICE.id]);
  });

  for (const [name, remove] of [
    ['an admin deletes their membership', () => ok(alice('DELETE', `/api/organizations/${org}/members/${BOB.id}`))],
    ['they leave', () => ok(bob('POST', `/api/organizations/${org}/leave`))],
    ['an admin deletes it while they are suspended', async () => {
      await suspend();
      await ok(alice('DELETE', `/api/organizations/${org}/members/${BOB.id}`));
    }],
  ] as const) {
    test(`loses the same access when ${name}`, async () => {
      await remove();
      for (const item of [mine, shared]) {
        await refused('GET', `/api/projects/${item.project}`);
        await refused('PATCH', `/api/tasks/${item.task}`, { title: 'Taken' });
      }
      assert.deepEqual(
        (await ok(bob('GET', '/api/projects'))).map((row: { id: string }) => row.id),
        [personal.project],
      );
      const left = (
        await db.execute(`SELECT project_id FROM task_sync_project_access WHERE user_id = '${BOB.id}'`)
      ).rows.map((row) => row.project_id);
      assert.deepEqual(left, [personal.project]);
    });
  }

  // Personal means the creator's alone, so the move would hand it back to them.
  for (const [state, remove] of [
    ['suspended', () => suspend()],
    ['gone', () => ok(bob('POST', `/api/organizations/${org}/leave`))],
  ] as const) {
    test(`an admin cannot make their project personal while they are ${state}`, async () => {
      await remove();
      const moved = await alice('PATCH', `/api/projects/${mine.project}`, { organizationId: null, name: 'Moved' });
      assert.equal(moved.status, 409, JSON.stringify(moved.body));
      assert.match(moved.body.error, /not an active member/);
      const project = await ok(alice('GET', `/api/projects/${mine.project}`));
      assert.deepEqual([project.organizationId, project.name], [org, 'Bob made this']);
      await refused('GET', `/api/projects/${mine.project}`);
      // Everything short of that move still works for the admin.
      await ok(alice('PATCH', `/api/projects/${mine.project}`, { organizationId: org, name: 'Renamed' }));
    });
  }

  test('their project can be made personal again once they are restored', async () => {
    await suspend();
    await ok(alice('POST', `/api/organizations/${org}/members/${BOB.id}/unsuspend`));
    await ok(alice('PATCH', `/api/projects/${mine.project}`, { organizationId: null }));
    assert.equal((await ok(bob('GET', `/api/projects/${mine.project}`))).userAccess, 'owner');
  });

  // `shared` names Bob directly, which would work again outside the organization.
  test('a project they are still named on cannot leave the organization', async () => {
    const other = (await ok(alice('POST', '/api/organizations', { name: 'Other' }))).id;
    await suspend();
    for (const organizationId of [null, other]) {
      const moved = await alice('PATCH', `/api/projects/${shared.project}`, { organizationId });
      assert.equal(moved.status, 409, JSON.stringify(moved.body));
      assert.match(moved.body.error, /removed from this organization/);
      await refused('GET', `/api/projects/${shared.project}`);
    }
    // Taking them off the project is the way through.
    await ok(alice('DELETE', `/api/projects/${shared.project}/members/${BOB.id}`));
    await ok(alice('PATCH', `/api/projects/${shared.project}`, { organizationId: null }));
    await refused('GET', `/api/projects/${shared.project}`);
  });

  test('someone outside the organization added to one project still has it', async () => {
    const carol = as(app, CAROL);
    await ok(alice('POST', `/api/projects/${shared.project}/members`, { identifier: '@carol', access: 'edit' }));
    await suspend();
    await ok(carol('PATCH', `/api/tasks/${shared.task}`, { title: 'Contractor edit' }));
    const [grant] = (
      await db.execute(`SELECT user_access FROM task_sync_project_access WHERE user_id = '${CAROL.id}'`)
    ).rows;
    assert.equal(grant?.user_access, 'edit');
  });
});
