import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasDb,
  setTestEnv,
  resetDatabase,
  as,
  ALICE,
  BOB,
  CAROL,
} from '../test/harness.js';

/**
 * The rules that matter, exercised through real HTTP.
 *
 * Every case here was found or verified by hand while building M11 — these are
 * the ones that were actually wrong at some point, not a survey of the surface.
 * The point of writing them down is that nobody has to remember to check again.
 */
describe('authorization, end to end', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>;
  let bob: ReturnType<typeof as>;
  let carol: ReturnType<typeof as>;

  before(async () => {
    setTestEnv();
    // Imported after the env is set: `db` is a module singleton built from
    // DATABASE_URL at import time, so importing earlier would bind to the wrong
    // database (or to none).
    const { createApp } = await import('../app.js');
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> });
    const { app } = createApp();
    alice = as(app, ALICE);
    bob = as(app, BOB);
    carol = as(app, CAROL);
  });

  test('an unauthenticated request is refused', async () => {
    const { createApp } = await import('../app.js');
    const { app } = createApp();
    const res = await app.request('/api/projects');
    assert.equal(res.status, 401);
  });

  test('a public project does not appear in a stranger list or search', async () => {
    const created = await alice('POST', '/api/projects', { name: 'Open plans' });
    assert.equal(created.status, 201);
    const projectId = created.body.id;
    await alice('POST', '/api/tasks', {
      title: 'a needle worth finding',
      projectId,
    });
    assert.equal(
      (await alice('PATCH', `/api/projects/${projectId}/visibility`, { visibility: 'public' }))
        .status,
      200,
    );

    // Reachable by id — that is what public means.
    assert.equal((await carol('GET', `/api/projects/${projectId}`)).status, 200);

    // But NOT enumerable. This was the leak: `accessibleProjectIds` folded every
    // public project into every user's read scope, which put strangers' work in
    // your lists and made search a cross-tenant grep.
    const list = await carol('GET', '/api/projects');
    assert.equal(list.status, 200);
    assert.equal(
      list.body.some((p: { id: string }) => p.id === projectId),
      false,
      'a public project must not appear in a stranger’s project list',
    );

    const search = await carol('GET', '/api/search?q=needle');
    assert.equal(
      JSON.stringify(search.body).includes('a needle worth finding'),
      false,
      'a public project must not be searchable by a stranger',
    );
  });

  test('the member roster needs membership, and carries no email', async () => {
    const created = await alice('POST', '/api/projects', { name: 'Roster test' });
    const projectId = created.body.id;
    await alice('PATCH', `/api/projects/${projectId}/visibility`, { visibility: 'public' });
    await alice('POST', `/api/projects/${projectId}/members`, { identifier: '@bob' });

    // Read access is not enough — public satisfies read, and a roster is not public.
    assert.equal((await carol('GET', `/api/projects/${projectId}/members`)).status, 403);

    const roster = await bob('GET', `/api/projects/${projectId}/members`);
    assert.equal(roster.status, 200);
    assert.equal(
      Object.hasOwn(roster.body[0], 'email'),
      false,
      'the roster must not carry email',
    );
  });

  test('only the owner can delete a project, not an edit member', async () => {
    const created = await alice('POST', '/api/projects', { name: 'Not yours to delete' });
    const projectId = created.body.id;
    await alice('POST', `/api/projects/${projectId}/members`, {
      identifier: '@bob',
      access: 'edit',
    });

    assert.equal((await bob('DELETE', `/api/projects/${projectId}`)).status, 403);
    assert.equal((await alice('DELETE', `/api/projects/${projectId}`)).status, 204);
  });

  describe('task numbering', () => {
    test('a number is never reused, even when the highest task leaves', async () => {
      const a = (await alice('POST', '/api/projects', { name: 'Numbering Alpha' })).body;
      const b = (await alice('POST', '/api/projects', { name: 'Numbering Beta' })).body;

      const first = await alice('POST', '/api/tasks', { title: 'one', projectId: a.id });
      const second = await alice('POST', '/api/tasks', { title: 'two', projectId: a.id });
      assert.equal(first.body.taskNumber, 1);
      assert.equal(second.body.taskNumber, 2);

      // Move the HIGHEST-numbered task away. Under MAX(task_number)+1 this freed
      // 2 for the next task, so two different tasks would both have been A-2.
      const moved = await alice('PATCH', `/api/tasks/${second.body.id}`, { projectId: b.id });
      assert.equal(moved.status, 200);

      const third = await alice('POST', '/api/tasks', { title: 'three', projectId: a.id });
      assert.equal(third.body.taskNumber, 3, 'the vacated number must stay vacated');
    });

    test('a moved task remembers what it used to be called', async () => {
      const from = (await alice('POST', '/api/projects', { name: 'Origin Place' })).body;
      const to = (await alice('POST', '/api/projects', { name: 'Destination Place' })).body;
      assert.ok(from.key, 'a project should get a key');

      const t = await alice('POST', '/api/tasks', { title: 'wanderer', projectId: from.id });
      const wasCalled = `${from.key}-${t.body.taskNumber}`;

      const moved = await alice('PATCH', `/api/tasks/${t.body.id}`, { projectId: to.id });
      assert.equal(moved.status, 200);
      assert.notEqual(moved.body.taskNumber, null);
      assert.deepEqual(
        moved.body.previousIdentifiers,
        [wasCalled],
        'the old identifier is unreconstructable once the number changes, so it must be kept',
      );
    });

    test('concurrent creates never collide on a number', async () => {
      const p = (await alice('POST', '/api/projects', { name: 'Race Project' })).body;
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          alice('POST', '/api/tasks', { title: `racer ${i}`, projectId: p.id }),
        ),
      );
      assert.equal(results.every((r) => r.status === 201), true, 'no create should fail');
      const numbers = results.map((r) => r.body.taskNumber).sort((x, y) => x - y);
      assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6, 7, 8]);
    });
  });

  describe('project keys', () => {
    test('renaming the key retires the old one and keeps the numbers', async () => {
      const p = (await alice('POST', '/api/projects', { name: 'Polaroid' })).body;
      assert.equal(p.key, 'POLA');

      const t = await alice('POST', '/api/tasks', { title: 'develop', projectId: p.id });
      assert.equal(t.body.taskNumber, 1);

      const renamed = await alice('PATCH', `/api/projects/${p.id}`, {
        name: 'Rewind',
        key: 'REWI',
      });
      assert.equal(renamed.status, 200);
      assert.equal(renamed.body.key, 'REWI');
      assert.deepEqual(renamed.body.previousKeys, ['POLA']);

      // A key change is a rename, not a renumber: POLA-1 and REWI-1 are one task.
      const after = await alice('GET', `/api/tasks/${t.body.id}`);
      assert.equal(after.body.taskNumber, 1);
    });

    test('a retired key stays reserved, so an old identifier can never mean two things', async () => {
      const p = (await alice('POST', '/api/projects', { name: 'Zenith' })).body;
      assert.equal(p.key, 'ZENI');
      await alice('PATCH', `/api/projects/${p.id}`, { key: 'ZNTH' });

      // Another project may not adopt ZENI — ZENI-4 is already written down.
      const other = (await alice('POST', '/api/projects', { name: 'Second one' })).body;
      const stolen = await alice('PATCH', `/api/projects/${other.id}`, { key: 'ZENI' });
      assert.equal(stolen.status, 409);

      // And a fresh project whose name derives to ZENI gets ZENI2 instead.
      const derived = (await alice('POST', '/api/projects', { name: 'Zenith' })).body;
      assert.notEqual(derived.key, 'ZENI');
    });

    test('a key is lowercased in, uppercased out', async () => {
      const p = (await alice('POST', '/api/projects', { name: 'Casing Test' })).body;
      const res = await alice('PATCH', `/api/projects/${p.id}`, { key: 'cast' });
      assert.equal(res.status, 200);
      assert.equal(res.body.key, 'CAST');
    });

    test('an edit-member cannot change the key', async () => {
      const p = (await alice('POST', '/api/projects', { name: 'Shared Keys' })).body;
      await alice('POST', `/api/projects/${p.id}/members`, {
        identifier: '@bob',
        access: 'edit',
      });

      // Bob can edit the project's name — that is what edit access is for.
      assert.equal((await bob('PATCH', `/api/projects/${p.id}`, { name: 'Renamed' })).status, 200);
      // But not the identifier everyone else has already written down.
      assert.equal((await bob('PATCH', `/api/projects/${p.id}`, { key: 'BOBK' })).status, 403);
    });
  });

  describe('organizations', () => {
    let orgId: string;
    let orgProjectId: string;

    before(async () => {
      const org = await alice('POST', '/api/organizations', { name: 'Harness Org' });
      assert.equal(org.status, 201);
      orgId = org.body.id;
      await alice('POST', `/api/organizations/${orgId}/members`, { identifier: '@bob' });
      const project = await alice('POST', '/api/projects', {
        name: 'Org work',
        organizationId: orgId,
      });
      assert.equal(project.status, 201);
      orgProjectId = project.body.id;
    });

    test('an org member reaches an org project with no per-project row', async () => {
      const res = await bob('GET', `/api/projects/${orgProjectId}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.userAccess, 'edit');

      const list = await bob('GET', '/api/projects');
      assert.equal(list.body.some((p: { id: string }) => p.id === orgProjectId), true);
    });

    test('an outsider gets nothing from the project being in an org', async () => {
      assert.equal((await carol('GET', `/api/projects/${orgProjectId}`)).status, 403);
      assert.equal((await carol('GET', `/api/organizations/${orgId}`)).status, 404);
      const list = await carol('GET', '/api/projects');
      assert.equal(list.body.some((p: { id: string }) => p.id === orgProjectId), false);
    });

    test('a guest is denied org-wide access but keeps explicit project access', async () => {
      await alice('POST', `/api/organizations/${orgId}/members`, {
        identifier: '@carol',
        role: 'guest',
      });
      // In the org, but a guest — the org grants nothing on its own.
      assert.equal((await carol('GET', `/api/projects/${orgProjectId}`)).status, 403);

      await alice('POST', `/api/projects/${orgProjectId}/members`, {
        identifier: '@carol',
        access: 'view',
      });
      const res = await carol('GET', `/api/projects/${orgProjectId}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.userAccess, 'view');
    });

    test('a plain member cannot delete an org project, an admin can', async () => {
      const p = await alice('POST', '/api/projects', {
        name: 'Deletable',
        organizationId: orgId,
      });
      assert.equal((await bob('DELETE', `/api/projects/${p.body.id}`)).status, 403);

      await alice('PATCH', `/api/organizations/${orgId}/members/${BOB.id}`, { role: 'admin' });
      assert.equal((await bob('DELETE', `/api/projects/${p.body.id}`)).status, 204);
      await alice('PATCH', `/api/organizations/${orgId}/members/${BOB.id}`, { role: 'member' });
    });

    test('an org cannot lose its last owner', async () => {
      const demote = await alice('PATCH', `/api/organizations/${orgId}/members/${ALICE.id}`, {
        role: 'member',
      });
      assert.equal(demote.status, 403);
      assert.equal((await alice('POST', `/api/organizations/${orgId}/leave`)).status, 403);
    });

    test('an admin cannot promote themselves to owner', async () => {
      await alice('PATCH', `/api/organizations/${orgId}/members/${BOB.id}`, { role: 'admin' });
      const res = await bob('PATCH', `/api/organizations/${orgId}/members/${BOB.id}`, {
        role: 'owner',
      });
      assert.equal(res.status, 403);
      await alice('PATCH', `/api/organizations/${orgId}/members/${BOB.id}`, { role: 'member' });
    });

    test('a task can only be assigned to someone who can see its project', async () => {
      // A fresh project, because the guest test above gave Carol an explicit
      // membership on orgProjectId — on that one she genuinely can be assigned.
      const p = await alice('POST', '/api/projects', {
        name: 'Assignment scope',
        organizationId: orgId,
      });
      const task = await alice('POST', '/api/tasks', {
        title: 'Assign me',
        projectId: p.body.id,
      });
      assert.equal(
        (await alice('PATCH', `/api/tasks/${task.body.id}`, { assigneeId: BOB.id })).status,
        200,
      );
      // Carol is a guest here, so she is not assignable org-wide.
      const outsider = await alice('PATCH', `/api/tasks/${task.body.id}`, {
        assigneeId: CAROL.id,
      });
      assert.equal(outsider.status, 403);
    });

    test('suspending removes org access but leaves the account working', async () => {
      const before = await bob('GET', `/api/projects/${orgProjectId}`);
      assert.equal(before.status, 200);

      const suspend = await alice(
        'POST',
        `/api/organizations/${orgId}/members/${BOB.id}/suspend`,
        { reassignTo: null },
      );
      assert.equal(suspend.status, 200);

      assert.equal((await bob('GET', `/api/projects/${orgProjectId}`)).status, 403);
      // The key is account-wide, not org-scoped: leaving one company must not
      // cost you your own Lucidity.
      assert.equal((await bob('GET', '/api/users/me')).status, 200);

      await alice('POST', `/api/organizations/${orgId}/members/${BOB.id}/unsuspend`);
      assert.equal((await bob('GET', `/api/projects/${orgProjectId}`)).status, 200);
    });

    test('a handle is one namespace across people and organizations', async () => {
      // An org cannot take a name a person holds.
      const clash = await alice('PATCH', `/api/organizations/${orgId}`, { handle: 'bob' });
      assert.equal(clash.status, 409);

      // And a person cannot take one an org holds — but only for a string that
      // is legal on both sides. Org handles allow hyphens and user handles allow
      // underscores, so 'harness-org' can never be claimed by a person anyway:
      // it fails validation long before the uniqueness check. The overlap that
      // actually needs guarding is plain letters and numbers.
      const acme = await alice('POST', '/api/organizations', { name: 'Acme' });
      assert.equal(acme.body.handle, 'acme');
      const taken = await carol('PATCH', '/api/users/me/handle', { handle: 'acme' });
      assert.equal(taken.status, 409);
    });

    test('a shared project reports time for everyone, not just the author', async () => {
      // Fresh again — Carol holds a view membership on orgProjectId by now.
      const p = await alice('POST', '/api/projects', {
        name: 'Timing scope',
        organizationId: orgId,
      });
      const task = await alice('POST', '/api/tasks', {
        title: 'Timed',
        projectId: p.body.id,
      });
      // Bob did not create this task; before the seam conversion this 404'd.
      const start = await bob('POST', `/api/tasks/${task.body.id}/timer/start`, {});
      assert.equal(start.status, 201);
      const sessions = await alice('GET', `/api/tasks/${task.body.id}/time-sessions`);
      assert.equal(sessions.status, 200);
      assert.equal(sessions.body.length, 1);
      assert.equal((await carol('GET', `/api/tasks/${task.body.id}/time-sessions`)).status, 403);
    });
  });
});
