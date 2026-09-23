import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

describe('organization privacy and access', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>;
  let bob: ReturnType<typeof as>;
  let carol: ReturnType<typeof as>;

  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js');
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> });
    const { app } = createApp();
    alice = as(app, ALICE);
    bob = as(app, BOB);
    carol = as(app, CAROL);
  });

  test('an invited member, then owner, cannot inherit the inviter’s other organizations or tasks', async () => {
    const shared = await alice('POST', '/api/organizations', { name: 'Shared' });
    const privateOrg = await alice('POST', '/api/organizations', { name: 'Private org' });
    const sharedProject = await alice('POST', '/api/projects', {
      name: 'Shared work',
      organizationId: shared.body.id,
    });
    const privateProject = await alice('POST', '/api/projects', {
      name: 'Private work',
      organizationId: privateOrg.body.id,
    });
    const sharedTask = await alice('POST', '/api/tasks', {
      title: 'Isolation shared task',
      projectId: sharedProject.body.id,
    });
    const privateTask = await alice('POST', '/api/tasks', {
      title: 'Isolation private task',
      projectId: privateProject.body.id,
    });
    const inbox = await alice('POST', '/api/tasks', { title: 'Isolation inbox task' });
    const invited = await alice('POST', `/api/organizations/${shared.body.id}/members`, {
      identifier: '@bob',
    });
    assert.equal(invited.status, 201);
    assert.equal(invited.body.role, 'member');

    for (const role of ['member', 'owner']) {
      if (role === 'owner') {
        assert.equal(
          (
            await alice('PATCH', `/api/organizations/${shared.body.id}/members/${BOB.id}`, {
              role,
            })
          ).status,
          200
        );
      }
      const orgs = await bob('GET', '/api/organizations');
      assert.equal(orgs.status, 200);
      assert.deepEqual(
        orgs.body.map((o: { id: string; viewerRole: string }) => [o.id, o.viewerRole]),
        [[shared.body.id, role]]
      );
      assert.equal((await bob('GET', `/api/organizations/${privateOrg.body.id}`)).status, 404);
      assert.equal(
        (await bob('GET', `/api/organizations/${privateOrg.body.id}/members`)).status,
        404
      );
      assert.equal(
        (await bob('PATCH', `/api/organizations/${privateOrg.body.id}`, { name: 'Taken' })).status,
        404
      );
      assert.equal((await bob('GET', `/api/tasks/${sharedTask.body.id}`)).status, 200);
      assert.equal((await bob('GET', `/api/tasks/${privateTask.body.id}`)).status, 403);
      assert.equal(
        (await bob('PATCH', `/api/tasks/${privateTask.body.id}`, { title: 'Taken' })).status,
        403
      );
      assert.equal((await bob('GET', `/api/tasks/${inbox.body.id}`)).status, 404);
      const listed = await bob('GET', '/api/tasks');
      assert.equal(listed.status, 200);
      const ids = listed.body.tasks.map((t: { id: string }) => t.id);
      assert.ok(ids.includes(sharedTask.body.id));
      assert.ok(!ids.includes(privateTask.body.id));
      assert.ok(!ids.includes(inbox.body.id));
      const projects = await bob('GET', '/api/projects');
      assert.deepEqual(
        projects.body.map((p: { id: string }) => p.id),
        [sharedProject.body.id]
      );
    }
  });

  test('admins cannot grant ownership through either invitation endpoint', async () => {
    const org = await alice('POST', '/api/organizations', { name: 'Admin invitations' });
    assert.equal(
      (
        await alice('POST', `/api/organizations/${org.body.id}/members`, {
          identifier: '@bob',
          role: 'admin',
        })
      ).status,
      201
    );
    assert.equal(
      (
        await bob('POST', `/api/organizations/${org.body.id}/members`, {
          identifier: '@carol',
          role: 'owner',
        })
      ).status,
      403
    );
    assert.equal(
      (
        await bob('POST', `/api/organizations/${org.body.id}/invitations`, {
          email: 'new-owner@harness.test',
          role: 'owner',
        })
      ).status,
      403
    );
    assert.equal((await carol('GET', `/api/organizations/${org.body.id}`)).status, 404);
    assert.equal(
      (
        await bob('POST', `/api/organizations/${org.body.id}/members`, {
          identifier: '@carol',
          role: 'member',
        })
      ).status,
      201
    );
  });

  test('delegating invitations does not delegate the ability to grant higher roles', async () => {
    const org = await alice('POST', '/api/organizations', { name: 'Delegated invitations' });
    await alice('POST', `/api/organizations/${org.body.id}/members`, { identifier: '@bob' });
    assert.equal(
      (
        await alice('PATCH', `/api/organizations/${org.body.id}/settings`, {
          invitations: 'member',
        })
      ).status,
      200
    );
    for (const role of ['admin', 'owner']) {
      assert.equal(
        (
          await bob('POST', `/api/organizations/${org.body.id}/members`, {
            identifier: '@carol',
            role,
          })
        ).status,
        403
      );
    }
    assert.equal(
      (
        await bob('POST', `/api/organizations/${org.body.id}/members`, {
          identifier: '@carol',
          role: 'member',
        })
      ).status,
      201
    );
  });

  test('identity and organization responses, including errors, cannot be cached', async () => {
    const { createApp } = await import('../app.js');
    const { app } = createApp();
    for (const path of ['/api/users/me', '/api/organizations', '/api/tasks']) {
      for (const key of [ALICE.key, 'luc_invalid_key']) {
        const res = await app.request(path, { headers: { Authorization: `Bearer ${key}` } });
        assert.equal(res.status, key === ALICE.key ? 200 : 401);
        assert.match(res.headers.get('Cache-Control') ?? '', /no-store/);
      }
    }
  });

  test('a profile hides unrelated organization affiliations from a signed-in stranger', async () => {
    const org = await alice('POST', '/api/organizations', { name: 'Confidential affiliation' });
    assert.equal(org.status, 201);
    const profile = await carol('GET', '/api/users/by-handle/alice/organizations');
    assert.equal(profile.status, 200);
    assert.deepEqual(profile.body, []);

    const project = await alice('POST', '/api/projects', { name: 'Shared personal project' });
    assert.equal(project.status, 201);
    assert.equal(
      (
        await alice('POST', `/api/projects/${project.body.id}/members`, {
          identifier: '@carol',
          access: 'edit',
        })
      ).status,
      201
    );
    const collaboratorProfile = await carol('GET', '/api/users/by-handle/alice/organizations');
    assert.equal(collaboratorProfile.status, 200);
    assert.deepEqual(collaboratorProfile.body, []);
    const ownProfile = await alice('GET', '/api/users/by-handle/alice/organizations');
    assert.equal(
      ownProfile.body.some((row: { id: string }) => row.id === org.body.id),
      true
    );
  });

  test('an organization public profile cannot reveal people or their roles to outsiders', async () => {
    const org = await alice('POST', '/api/organizations', { name: 'Private roster' });
    const profile = await carol('GET', `/api/organizations/by-handle/${org.body.handle}`);
    assert.equal(profile.status, 200);
    assert.equal(profile.body.viewerRole, null);
    assert.deepEqual(profile.body.members, []);
    const ownProfile = await alice('GET', `/api/organizations/by-handle/${org.body.handle}`);
    assert.equal(
      ownProfile.body.members.some((row: { userId: string }) => row.userId === ALICE.id),
      true
    );
  });

  test('only mutual active affiliations appear, with the profile owner’s role', async () => {
    const shared = await alice('POST', '/api/organizations', { name: 'Mutual affiliation' });
    const hidden = await alice('POST', '/api/organizations', { name: 'Unrelated affiliation' });
    assert.equal(
      (
        await alice('POST', `/api/organizations/${shared.body.id}/members`, {
          identifier: '@bob',
          role: 'member',
        })
      ).status,
      201
    );
    const profile = await bob('GET', '/api/users/by-handle/alice/organizations');
    assert.equal(profile.status, 200);
    assert.deepEqual(
      profile.body.map((row: { id: string }) => row.id),
      [shared.body.id]
    );
    assert.equal(
      profile.body.find((row: { id: string }) => row.id === shared.body.id)?.role,
      'owner'
    );
    assert.equal(
      profile.body.some((row: { id: string }) => row.id === hidden.body.id),
      false
    );
    const ownOrgs = await bob('GET', '/api/organizations');
    const ownIds = new Set(ownOrgs.body.map((row: { id: string }) => row.id));
    assert.ok(profile.body.every((row: { id: string }) => ownIds.has(row.id)));

    assert.equal(
      (await alice('POST', `/api/organizations/${shared.body.id}/members/${BOB.id}/suspend`, {}))
        .status,
      200
    );
    const suspendedViewer = await bob('GET', '/api/users/by-handle/alice/organizations');
    assert.equal(
      suspendedViewer.body.some((row: { id: string }) => row.id === shared.body.id),
      false
    );
    const suspendedPerson = await alice('GET', '/api/users/by-handle/bob/organizations');
    assert.equal(
      suspendedPerson.body.some((row: { id: string }) => row.id === shared.body.id),
      false
    );
    const suspendedOrgProfile = await bob(
      'GET',
      `/api/organizations/by-handle/${shared.body.handle}`
    );
    assert.equal(suspendedOrgProfile.body.viewerRole, null);
    assert.deepEqual(suspendedOrgProfile.body.members, []);

    assert.equal(
      (await alice('POST', `/api/organizations/${shared.body.id}/members/${BOB.id}/unsuspend`, {}))
        .status,
      200
    );
    const restored = await bob('GET', '/api/users/by-handle/alice/organizations');
    assert.ok(restored.body.some((row: { id: string }) => row.id === shared.body.id));
    assert.equal(
      (await alice('DELETE', `/api/organizations/${shared.body.id}/members/${BOB.id}`)).status,
      204
    );
    const removed = await bob('GET', '/api/users/by-handle/alice/organizations');
    assert.equal(
      removed.body.some((row: { id: string }) => row.id === shared.body.id),
      false
    );
  });
});
