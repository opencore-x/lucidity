import { registerComputerPairingTests } from '../test/computerPairing.js';
import { registerJournalSearchTests } from '../test/journalSearch.js';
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

  test('redirects the legacy homepage and keeps the API health endpoints', async () => {
    const { createApp } = await import('../app.js');
    const { app } = createApp();
    const homepage = await app.request('https://lucidity.my/');
    assert.equal(homepage.status, 308);
    assert.equal(homepage.headers.get('Location'), 'https://lucidity.build/');
    for (const origin of ['https://api.lucidity.build', 'https://api.lucidity.my', 'http://localhost:3001']) {
      const response = await app.request(origin + '/');
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'ok' });
    }
  });

  test('public setup and policy pages remain readable with a stale Clerk cookie', async () => {
    const { createApp } = await import('../app.js');
    const { app } = createApp();
    for (const path of ['/connect-computer', '/about', '/privacy', '/terms']) {
      const response = await app.request(`https://lucidity.my${path}`, {
        headers: { Cookie: '__session=stale-session-from-the-previous-instance' },
      });
      assert.equal(response.status, 200, path);
    }
    const homepage = await app.request('https://lucidity.my/?utm_source=docs', {
      headers: { Cookie: '__session=stale-session-from-the-previous-instance' },
    });
    assert.equal(homepage.status, 308);
    assert.equal(homepage.headers.get('Location'), 'https://lucidity.build/?utm_source=docs');
  });

  /**
   * First-launch identity, which the API-key harness can't reach through HTTP —
   * `as()` authenticates with a `luc_` key and the seeded users have no clerk_id, so
   * the just-in-time branch of `getCurrentUser` is only exercisable at this level.
   * Worth testing anyway: it is the first thing that runs for a brand-new account,
   * and it was 500ing four ways at once.
   */
  describe('just-in-time user creation', () => {
    const clerkId = 'user_racing_first_launch';
    const email = 'racer@first-launch.test';

    /**
     * `getCurrentUser` behind a real request, with Clerk stubbed.
     *
     * The harness authenticates with `luc_` keys, so the just-in-time branch is
     * unreachable through the normal helper — and testing the insert shape by hand
     * would prove the mechanism without proving the handler uses it, which is the
     * gap all three #264 leaks lived in. `getAuth(c)` is just `c.get('clerkAuth')()`,
     * so setting that plus a stub client drives the actual function.
     */
    const callAsClerkUser = async (
      id: string,
      address: string,
      /**
       * Runs inside the stubbed Clerk call — i.e. after `getCurrentUser` has looked
       * for the user and not found them, and before it inserts. That is exactly where
       * the race window is in production (the Clerk round trip is the slow part), so
       * creating the row from here reproduces "somebody else got there first"
       * deterministically instead of hoping four `Promise.all` requests interleave.
       */
      duringClerkCall?: () => Promise<void>,
      legacy = false,
    ) => {
      const { Hono } = await import('hono');
      const { getCurrentUser } = await import('../lib/auth.js');
      const { isAppError } = await import('../lib/errors.js');

      const app = new Hono();
      app.get('/whoami', async (c) => {
        c.set('legacyClerkAuth', legacy);
        c.set('clerkAuth' as never, (() => ({ userId: id })) as never);
        c.set('clerk' as never, {
          users: {
            getUser: async () => {
              await duringClerkCall?.();
              return {
                emailAddresses: [{ emailAddress: address }],
                firstName: 'Racer',
                lastName: null,
                imageUrl: null,
              };
            },
          },
        } as never);
        try {
          const user = await getCurrentUser(c);
          return c.json({ id: user!.id, email: user!.email, clerkId: user!.clerkId });
        } catch (e) {
          if (isAppError(e)) return c.json({ error: e.message, code: e.code }, e.statusCode);
          throw e;
        }
      });

      const res = await app.request('/whoami');
      return { status: res.status, body: (await res.json()) as Record<string, string> };
    };

    test('losing the create race returns the winner row, not a 500', async () => {
      // The app opens by firing /users/me, /tasks, /projects and /organizations at
      // once. On a new account all four reach the lookup, all four miss, and all four
      // insert — so before this, one won and the rest died on a unique violation,
      // which the client renders as a failed fetch on the first screen a new person
      // ever sees. Whoever just accepted an invitation is the likeliest to meet it.
      const { db } = await import('../lib/db.js');
      const { users, eq } = await import('@lucidity/db');
      const { uuidv7 } = await import('uuidv7');

      const winnerId = uuidv7();
      const res = await callAsClerkUser(clerkId, email, async () => {
        // The sibling request, landing while we're still talking to Clerk.
        await db.insert(users).values({ id: winnerId, clerkId, email, name: 'Racer' });
      });

      assert.equal(res.status, 200, 'losing the race must be free, not a 500');
      assert.equal(res.body['id'], winnerId, 'the loser must return the row that won');

      const rows = await db.select().from(users).where(eq(users.clerkId, clerkId));
      assert.equal(rows.length, 1, 'one Clerk account must never become two users');
    });

    test('four concurrent first launches all succeed, as one user', async () => {
      // The end-to-end shape of the same thing. Whether these actually interleave
      // depends on the pool, so the deterministic case above is the one that proves
      // the branch — this one guards the whole path.
      const results = await Promise.all(
        Array.from({ length: 4 }, () => callAsClerkUser('user_four_at_once', 'four@at-once.test')),
      );
      assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200]);
      assert.equal(new Set(results.map((r) => r.body['id'])).size, 1);
    });

    test('a second launch reuses the row rather than making another', async () => {
      const again = await callAsClerkUser(clerkId, email);
      assert.equal(again.status, 200);

      const { db } = await import('../lib/db.js');
      const { users, eq } = await import('@lucidity/db');
      assert.equal((await db.select().from(users).where(eq(users.clerkId, clerkId))).length, 1);
    });

    test('a different Clerk account claiming a known address is refused, not adopted', async () => {
      // Not a race — a second Clerk id for an address Lucidity already knows. It has
      // to fail: handing the existing account to whoever signs up with its address
      // next is an account takeover, and Clerk will issue an id for an address
      // somebody else verified first.
      const impostor = await callAsClerkUser('user_someone_else', email);
      assert.equal(impostor.status, 409);
      assert.equal(impostor.body['code'], 'EMAIL_ALREADY_LINKED');

      const { db } = await import('../lib/db.js');
      const { users, eq } = await import('@lucidity/db');
      const [owner] = await db.select().from(users).where(eq(users.email, email));
      assert.equal(owner!.clerkId, clerkId, 'the address must stay with its original account');
    });

    test('production and legacy sessions keep the same Lucidity account after migration', async () => {
      const { db } = await import('../lib/db.js');
      const { users, eq } = await import('@lucidity/db');
      const original = await callAsClerkUser('user_before_cutover', 'cutover@identity.test');
      await db.update(users).set({
        clerkId: 'user_after_cutover',
        legacyClerkId: 'user_before_cutover',
      }).where(eq(users.id, original.body['id']!));

      const production = await callAsClerkUser('user_after_cutover', 'cutover@identity.test');
      const previous = await callAsClerkUser('user_before_cutover', 'cutover@identity.test', undefined, true);
      assert.equal(production.status, 200);
      assert.equal(previous.status, 200);
      assert.equal(production.body['id'], original.body['id']);
      assert.equal(previous.body['id'], original.body['id']);
      assert.equal(previous.body['clerkId'], 'user_after_cutover');

      const impostor = await callAsClerkUser('user_unmapped_cutover', 'cutover@identity.test');
      assert.equal(impostor.status, 409);
    });

    test('legacy sessions cannot create new users after production cutover', async () => {
      const result = await callAsClerkUser('user_new_legacy', 'new-legacy@identity.test', undefined, true);
      assert.equal(result.status, 401);
      const { db } = await import('../lib/db.js');
      const { users, eq } = await import('@lucidity/db');
      assert.equal((await db.select().from(users).where(eq(users.clerkId, 'user_new_legacy'))).length, 0);
    });
  });

  test('computer records persist per account and keep the pairing date on reconnect', async () => {
      const { computerStore } = await import('../room/computers.js');
      assert.equal(await computerStore.get(ALICE.id), null);
      assert.equal(await computerStore.get(BOB.id), null);
      const paired = await computerStore.observe(ALICE.id, 'desk-1', 'Desk');
      const reconnected = await computerStore.observe(
        ALICE.id,
        'desk-1',
        'Renamed desk',
      );
      assert.equal(reconnected.pairedAt, paired.pairedAt);
      assert.ok(reconnected.lastSeenAt >= paired.lastSeenAt);
      assert.deepEqual(await computerStore.get(ALICE.id), reconnected);
      assert.equal(await computerStore.get(BOB.id), null);
      const replacement = await computerStore.observe(
        ALICE.id,
        'laptop-2',
        'Laptop',
      );
      assert.equal(replacement.id, 'laptop-2');
      assert.ok(replacement.pairedAt >= paired.pairedAt);
      assert.deepEqual(await computerStore.get(ALICE.id), replacement);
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

  describe('the activity feed', () => {
    test('being assigned tells you; assigning yourself does not', async () => {
      const project = await alice('POST', '/api/projects', { name: 'Handover' });
      await alice('POST', `/api/projects/${project.body.id}/members`, {
        identifier: '@bob',
        access: 'edit',
      });
      const task = await alice('POST', '/api/tasks', {
        title: 'Chase the invoice',
        projectId: project.body.id,
      });

      const before = await bob('GET', '/api/notifications');
      const beforeCount = before.body.length;

      await alice('PATCH', `/api/tasks/${task.body.id}`, { assigneeId: BOB.id });
      const after = await bob('GET', '/api/notifications');
      assert.equal(after.body.length, beforeCount + 1);
      assert.equal(after.body[0].kind, 'assigned');
      assert.equal(after.body[0].targetId, task.body.id);
      assert.equal(after.body[0].actor.handle, ALICE.handle);

      // Alice hears nothing about her own action.
      const alices = await alice('GET', '/api/notifications');
      assert.equal(alices.body.some((n: { targetId: string }) => n.targetId === task.body.id), false);

      // Re-saving the same assignee is not news.
      await alice('PATCH', `/api/tasks/${task.body.id}`, { assigneeId: BOB.id });
      const again = await bob('GET', '/api/notifications');
      assert.equal(again.body.length, beforeCount + 1);
    });

    test('a comment reaches the owner and the assignee, not the author', async () => {
      const project = await alice('POST', '/api/projects', { name: 'Threaded' });
      await alice('POST', `/api/projects/${project.body.id}/members`, {
        identifier: '@bob',
        access: 'edit',
      });
      const task = await alice('POST', '/api/tasks', {
        title: 'Needs a decision',
        projectId: project.body.id,
      });

      const bobBefore = (await bob('GET', '/api/notifications')).body.length;
      const aliceBefore = (await alice('GET', '/api/notifications')).body.length;

      await bob('POST', `/api/tasks/${task.body.id}/comments`, { content: 'Still waiting' });

      // Alice owns it, so she hears. Bob wrote it, so he does not.
      const alices = await alice('GET', '/api/notifications');
      assert.equal(alices.body.length, aliceBefore + 1);
      assert.equal(alices.body[0].kind, 'commented');
      assert.match(String(alices.body[0].summary), /Still waiting/);
      assert.equal((await bob('GET', '/api/notifications')).body.length, bobBefore);
    });

    test('the feed is yours alone, and reading only moves forward', async () => {
      const unreadBefore = await alice('GET', '/api/notifications/unread');
      assert.ok(unreadBefore.body.unread >= 0);

      const marked = await alice('PATCH', '/api/notifications/read', {});
      assert.equal(marked.status, 200);
      assert.equal(marked.body.unread, 0);

      const all = await alice('GET', '/api/notifications');
      const first = all.body[0];
      if (first) {
        const readAt = first.readAt;
        assert.ok(readAt, 'expected it to be read');
        // Marking again must not rewrite when it was first seen.
        await alice('PATCH', '/api/notifications/read', {});
        const after = await alice('GET', '/api/notifications');
        assert.equal(after.body[0].readAt, readAt);

        // And nobody else can touch it.
        assert.equal((await bob('DELETE', `/api/notifications/${first.id}`)).status, 404);
        assert.equal((await alice('DELETE', `/api/notifications/${first.id}`)).status, 204);
      }
    });
  });

  describe('inbox triage proposals', () => {
    test('accepting a move files the Inbox task and gives it a number', async () => {
      const project = await alice('POST', '/api/projects', { name: 'Filing Cabinet' });
      const captured = await alice('POST', '/api/tasks', { title: 'Ring the plumber' });
      assert.equal(captured.body.projectId, null);
      assert.equal(captured.body.taskNumber, null);

      const proposal = await alice('POST', '/api/proposals', {
        kind: 'move',
        summary: 'Ring the plumber → Filing Cabinet',
        confidence: 0.9,
        source: 'inbox-triage',
        payload: {
          taskId: captured.body.id,
          projectId: project.body.id,
          projectName: project.body.name,
          reason: 'Mentions the same plumber as two tasks already there',
        },
      });
      assert.equal(proposal.status, 201);

      const accepted = await alice('POST', `/api/proposals/${proposal.body.id}/accept`, {});
      assert.equal(accepted.status, 200);
      assert.equal(accepted.body.status, 'accepted');
      assert.equal(accepted.body.resultId, captured.body.id);

      const moved = await alice('GET', `/api/tasks/${captured.body.id}`);
      assert.equal(moved.body.projectId, project.body.id);
      assert.equal(moved.body.taskNumber, 1);
      // Nothing to remember: it had no identifier before.
      assert.deepEqual(moved.body.previousIdentifiers, []);
    });

    test('a guess below the confidence floor is not worth asking about', async () => {
      const project = await alice('POST', '/api/projects', { name: 'Maybe' });
      const captured = await alice('POST', '/api/tasks', { title: 'Vague thought' });
      const res = await alice('POST', '/api/proposals', {
        kind: 'move',
        summary: 'Vague thought → Maybe',
        confidence: 0.4,
        source: 'inbox-triage',
        payload: {
          taskId: captured.body.id,
          projectId: project.body.id,
          projectName: 'Maybe',
        },
      });
      assert.equal(res.status, 400);
    });

    test('a move cannot file someone else task, or into a project you only read', async () => {
      const bobsTask = await bob('POST', '/api/tasks', { title: 'Bob thing' });
      const alicesProject = await alice('POST', '/api/projects', { name: 'Alice only' });

      const stealing = await alice('POST', '/api/proposals', {
        kind: 'move',
        summary: 'x',
        confidence: 0.95,
        source: 'inbox-triage',
        payload: {
          taskId: bobsTask.body.id,
          projectId: alicesProject.body.id,
          projectName: 'Alice only',
        },
      });
      // Creating is fine — a proposal is only a suggestion. Accepting is where it
      // has to be refused, because that is the step that would move the row.
      assert.equal(stealing.status, 201);
      const res = await alice('POST', `/api/proposals/${stealing.body.id}/accept`, {});
      assert.equal(res.status, 400);

      // And a project Alice can only read is not a destination.
      await alice('POST', `/api/projects/${alicesProject.body.id}/members`, {
        identifier: '@bob',
        access: 'view',
      });
      const bobsCapture = await bob('POST', '/api/tasks', { title: 'Bob capture' });
      const intoReadOnly = await bob('POST', '/api/proposals', {
        kind: 'move',
        summary: 'y',
        confidence: 0.95,
        source: 'inbox-triage',
        payload: {
          taskId: bobsCapture.body.id,
          projectId: alicesProject.body.id,
          projectName: 'Alice only',
        },
      });
      assert.equal((await bob('POST', `/api/proposals/${intoReadOnly.body.id}/accept`, {})).status, 400);
    });
  });

  describe('resolving an identifier', () => {
    test('a retired identifier still finds the task it belongs to', async () => {
      const from = await alice('POST', '/api/projects', { name: 'Openbook' });
      const to = await alice('POST', '/api/projects', { name: 'Landing Pad' });
      const task = await alice('POST', '/api/tasks', {
        title: 'Moves house',
        projectId: from.body.id,
      });
      const oldIdentifier = `${from.body.key}-${task.body.taskNumber}`;

      // Live: the identifier resolves and is not a redirect.
      const before = await alice('GET', `/api/tasks/by-identifier/${oldIdentifier}`);
      assert.equal(before.status, 200);
      assert.equal(before.body.task.id, task.body.id);
      assert.equal(before.body.redirected, false);

      await alice('PATCH', `/api/tasks/${task.body.id}`, { projectId: to.body.id });

      // Retired: still finds it, and says the name they used is not the one now.
      const after = await alice('GET', `/api/tasks/by-identifier/${oldIdentifier}`);
      assert.equal(after.status, 200);
      assert.equal(after.body.task.id, task.body.id);
      assert.equal(after.body.redirected, true);
      assert.notEqual(after.body.identifier, oldIdentifier);
    });

    test('an identifier is scoped to what you can reach, and rubbish is a 400', async () => {
      const p = await alice('POST', '/api/projects', { name: 'Sealed' });
      const t = await alice('POST', '/api/tasks', { title: 'Private', projectId: p.body.id });
      const identifier = `${p.body.key}-${t.body.taskNumber}`;

      assert.equal((await alice('GET', `/api/tasks/by-identifier/${identifier}`)).status, 200);
      // Carol can't see the project, so the identifier means nothing to her — 404
      // rather than 403, or the response confirms the task exists.
      assert.equal((await carol('GET', `/api/tasks/by-identifier/${identifier}`)).status, 404);

      assert.equal((await alice('GET', '/api/tasks/by-identifier/not-an-id')).status, 400);
      assert.equal((await alice('GET', '/api/tasks/by-identifier/ZZZZ-9999')).status, 404);
    });

    test('a key rename keeps old identifiers resolving, since the numbers stay', async () => {
      const p = await alice('POST', '/api/projects', { name: 'Polaroid Two' });
      const t = await alice('POST', '/api/tasks', { title: 'Shoot', projectId: p.body.id });
      const before = `${p.body.key}-${t.body.taskNumber}`;

      await alice('PATCH', `/api/projects/${p.body.id}`, { key: 'REWND' });

      const res = await alice('GET', `/api/tasks/by-identifier/${before}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.task.id, t.body.id);
      assert.equal(res.body.identifier, `REWND-${t.body.taskNumber}`);
      assert.equal(res.body.redirected, true);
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

    test('inviting a stranger by email says email is not set up, not that they do not exist', async () => {
      // The gap org invites exist for (#391): a colleague who has not signed up.
      // Without RESEND_API_KEY this has to say which of the two things is missing —
      // "no user with that email" reads as "they don't exist" when it means "we
      // can't reach them yet". The harness sets no key, so this is the real path.
      const res = await alice('POST', `/api/organizations/${orgId}/members`, {
        identifier: 'someone@neucleosoft.com',
      });
      assert.equal(res.status, 503);
      assert.equal(res.body.code, 'EMAIL_NOT_CONFIGURED');

      // A handle that doesn't exist is still a plain 404 — nothing to send there.
      const byHandle = await alice('POST', `/api/organizations/${orgId}/members`, {
        identifier: '@nobodyatall',
      });
      assert.equal(byHandle.status, 404);
    });

    describe('invitations', () => {
      test('inviting a stranger needs email configured, and says so', async () => {
        // The harness sets no RESEND_API_KEY, so this is the real not-configured
        // path. 503 rather than 404: "no user with that email" reads as "they do
        // not exist" when it means "we cannot reach them yet".
        const res = await alice('POST', `/api/organizations/${orgId}/invitations`, {
          email: 'priya@neucleosoft.com',
        });
        assert.equal(res.status, 503);
        assert.equal(res.body.code, 'EMAIL_NOT_CONFIGURED');
      });

      test('only an admin can invite', async () => {
        const res = await bob('POST', `/api/organizations/${orgId}/invitations`, {
          email: 'someone@example.com',
        });
        assert.equal(res.status, 403);
      });

      test('an unknown token is a 404 to a logged-out visitor', async () => {
        // The preview is deliberately unauthenticated — the recipient has no
        // account yet, which is the whole situation invitations exist for.
        const { createApp } = await import('../app.js');
        const { app } = createApp();
        const res = await app.request('/api/public/invitations/not-a-real-token');
        assert.equal(res.status, 404);
      });

      test('accepting a token that does not exist is a 404, not a 500', async () => {
        const res = await bob('POST', '/api/organizations/invitations/nope/accept', {});
        assert.equal(res.status, 404);
      });

      test('inviting someone already in the org is refused', async () => {
        // Bob is already a member, so mail to him would lead to "you are a member".
        const res = await alice('POST', `/api/organizations/${orgId}/invitations`, {
          email: BOB.email,
        });
        // Caught before the email check, so it is the 409 rather than the 503.
        assert.equal(res.status, 409);
      });

      test('the outstanding list is admin-only and starts empty', async () => {
        const mine = await alice('GET', `/api/organizations/${orgId}/invitations`);
        assert.equal(mine.status, 200);
        assert.deepEqual(mine.body, []);
        assert.equal((await bob('GET', `/api/organizations/${orgId}/invitations`)).status, 403);
      });

      /**
       * The whole path an invited person walks, which no test could reach before:
       * the send route needs RESEND_API_KEY and the harness deliberately has none.
       * Writing the row directly is the only way to exercise the half that matters
       * to the recipient — preview, landing page, accept — without a mail account.
       */
      describe('what the recipient sees', () => {
        // Its own org, so "Carol is not in it yet" is true regardless of what the
        // rest of the suite has done to the shared one — accepting is only
        // observable as a change, and a test that starts already-a-member proves
        // nothing.
        let inviteOrgId: string;

        before(async () => {
          const created = await alice('POST', '/api/organizations', {
            name: 'Invite Harness',
            handle: 'invite-harness',
          });
          assert.equal(created.status, 201);
          inviteOrgId = created.body.id;
        });

        const seed = async (opts: { token: string; expiresIn?: number }) => {
          const { db } = await import('../lib/db.js');
          const expires = new Date(Date.now() + (opts.expiresIn ?? 30 * 86400_000));
          await (db as unknown as { execute: (q: string) => Promise<unknown> }).execute(
            `insert into invitations (id, organization_id, email, role, token, expires_at, invited_by)
             values (gen_random_uuid(), '${inviteOrgId}', 'priya@neucleosoft.com', 'member',
                     '${opts.token}', '${expires.toISOString()}', '${ALICE.id}')`,
          );
        };

        test('a logged-out visitor is told who invited them and to what', async () => {
          await seed({ token: 'tok_preview_0000000000000000' });
          const { createApp } = await import('../app.js');
          const { app } = createApp();

          const res = await app.request('/api/public/invitations/tok_preview_0000000000000000');
          assert.equal(res.status, 200);
          const body = (await res.json()) as {
            status: string;
            email: string;
            role: string;
            invitedBy: string;
            organization: { name: string };
          };
          assert.equal(body.status, 'pending');
          assert.equal(body.email, 'priya@neucleosoft.com');
          assert.equal(body.role, 'member');
          // The name is the point — "someone invited you" reads as phishing.
          assert.equal(body.invitedBy, ALICE.name);
          assert.ok(body.organization.name);
        });

        test('an expired token previews as expired rather than vanishing', async () => {
          await seed({ token: 'tok_expired_0000000000000000', expiresIn: -1000 });
          const { createApp } = await import('../app.js');
          const { app } = createApp();
          const res = await app.request('/api/public/invitations/tok_expired_0000000000000000');
          assert.equal(res.status, 200);
          assert.equal(((await res.json()) as { status: string }).status, 'expired');

          // And accepting it is a 410, so the screen can say so specifically.
          assert.equal(
            (await carol('POST', '/api/organizations/invitations/tok_expired_0000000000000000/accept', {}))
              .status,
            410,
          );
        });

        test('accepting puts you in the org, and the token cannot be used twice', async () => {
          await seed({ token: 'tok_accept_00000000000000000' });

          // Carol is the outsider. 404 rather than 403 — an org she isn't in doesn't
          // admit to existing (`assertOrgRole`), which is also why the invitation
          // preview has to be a separate unauthenticated route.
          assert.equal((await carol('GET', `/api/organizations/${inviteOrgId}/members`)).status, 404);

          const res = await carol(
            'POST',
            '/api/organizations/invitations/tok_accept_00000000000000000/accept',
            {},
          );
          assert.equal(res.status, 200);
          assert.equal(res.body.role, 'member');
          // The screen routes to /org/<handle> on success, so the handle has to be here.
          assert.ok(res.body.organization.handle);

          assert.equal((await carol('GET', `/api/organizations/${inviteOrgId}/members`)).status, 200);

          const again = await carol(
            'POST',
            '/api/organizations/invitations/tok_accept_00000000000000000/accept',
            {},
          );
          assert.equal(again.status, 409);
        });

        test('the emailed link renders a page that hands off to the app', async () => {
          await seed({ token: 'tok_landing_0000000000000000' });
          const { createApp } = await import('../app.js');
          const { app } = createApp();

          const res = await app.request('/invite/tok_landing_0000000000000000');
          assert.equal(res.status, 200);
          assert.match(res.headers.get('content-type') ?? '', /text\/html/);
          const html = await res.text();
          assert.match(html, /lucidity:\/\/invite\/tok_landing_0000000000000000/);
          assert.match(html, new RegExp(ALICE.name));

          // Same 404-for-everything rule as the JSON preview, so a browser is not a
          // way to probe which tokens exist.
          assert.equal((await app.request('/invite/not-a-real-token')).status, 404);
        });
      });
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

    /**
     * By the time these run Alice is the owner, Bob is a plain member and Carol is
     * a guest with one explicit project — set up by the tests above, and exactly
     * the three roles procurement has to tell apart.
     */
    describe('procurement requests', () => {
      test('the first request makes the Procurement project, and PROC-1', async () => {
        const res = await bob('POST', '/api/requests', {
          organizationId: orgId,
          title: 'LED bulb',
          quantity: 4,
          forProjectId: orgProjectId,
        });
        assert.equal(res.status, 201);
        assert.equal(res.body.identifier, 'PROC-1');
        assert.equal(res.body.quantity, 4);
        // Unassigned on purpose — it lands in the queue rather than nowhere.
        assert.equal(res.body.task.assigneeId, null);

        const second = await alice('POST', '/api/requests', {
          organizationId: orgId,
          title: 'Extension lead',
        });
        assert.equal(second.body.identifier, 'PROC-2');
      });

      test('the org sees it by default; a guest does not', async () => {
        const mine = await alice('GET', `/api/requests?organizationId=${orgId}`);
        assert.equal(mine.status, 200);
        assert.equal(mine.body.length, 2);
        // Org-visible by default is the whole point: Alice never touched Bob's.
        assert.equal(
          mine.body.some((r: { task: { title: string } }) => r.task.title === 'LED bulb'),
          true,
        );

        // A guest reaches named projects, not the organization, and procurement is
        // an org-wide surface — so it is refused rather than filtered to empty.
        assert.equal((await carol('GET', `/api/requests?organizationId=${orgId}`)).status, 403);
      });

      test('a private request is hidden from the rest of the org', async () => {
        const res = await alice('POST', '/api/requests', {
          organizationId: orgId,
          title: 'Noise-cancelling headphones',
          isPrivate: true,
        });
        assert.equal(res.status, 201);
        const id = res.body.id;

        // Alice raised it. Bob is a plain member and is not on that list.
        assert.equal((await alice('GET', `/api/requests/${id}`)).status, 200);
        assert.equal((await bob('GET', `/api/requests/${id}`)).status, 404);
        const list = await bob('GET', `/api/requests?organizationId=${orgId}`);
        assert.equal(list.body.some((r: { id: string }) => r.id === id), false);

        // Assigning it to Bob is what lets him see it — a ticket nobody can reach
        // is a ticket nobody can fill.
        assert.equal(
          (await alice('PATCH', `/api/requests/${id}`, { assigneeId: BOB.id })).status,
          200,
        );
        assert.equal((await bob('GET', `/api/requests/${id}`)).status, 200);
      });

      test('only the requester or an admin can rewrite what was asked for', async () => {
        const res = await alice('POST', '/api/requests', {
          organizationId: orgId,
          title: 'Label printer',
        });
        const id = res.body.id;

        // Bob is a plain member: he can move it along, but not change what it says.
        const take = await bob('PATCH', `/api/requests/${id}`, { status: 'in_progress' });
        assert.equal(take.status, 200);
        assert.equal(take.body.task.status, 'in_progress');

        assert.equal((await bob('PATCH', `/api/requests/${id}`, { title: 'Nope' })).status, 403);
        assert.equal(
          (await alice('PATCH', `/api/requests/${id}`, { title: 'Label printer XL' })).status,
          200,
        );
      });

      test('a request cannot point at a project outside the org', async () => {
        const outside = await carol('POST', '/api/projects', { name: 'Carol private' });
        const res = await bob('POST', '/api/requests', {
          organizationId: orgId,
          title: 'Something',
          forProjectId: outside.body.id,
        });
        assert.equal(res.status, 400);
      });

      test('the sweep nags once about a stalled request, then stops', async () => {
        const res = await bob('POST', '/api/requests', {
          organizationId: orgId,
          title: 'Forgotten cable',
        });
        const id = res.body.id;

        // Touch it so `updatedAt` carries an application-clock timestamp. Straight
        // from the insert it's Postgres `now()`, which can land microseconds either
        // side of the Node clock the cutoff is built from — and then a days=0 sweep
        // is a coin flip rather than a test.
        await bob('PATCH', `/api/requests/${id}`, { notes: 'still waiting' });

        // Nothing is a week old, so a default sweep leaves it alone.
        assert.equal((await alice('POST', '/api/requests/sweep-stale', {})).body.swept, 0);

        // days=0 makes everything already-touched stalled, which is how this is
        // testable without waiting a week or faking a clock.
        const first = await alice('POST', '/api/requests/sweep-stale?days=0', {});
        assert.ok(first.body.swept >= 1);

        // Unassigned, so it went to the org's owners — Alice is one.
        const feed = await alice('GET', '/api/notifications');
        const nag = feed.body.find(
          (n: { targetId: string; kind: string }) => n.targetId === id && n.kind === 'stale',
        );
        assert.ok(nag, 'expected a stale notification');
        assert.match(String(nag.summary), /nobody has taken it/);

        // Running it again nags nobody: a sweep that fires every day forever is
        // how a feed teaches people to ignore it.
        const before = feed.body.length;
        await alice('POST', '/api/requests/sweep-stale?days=0', {});
        assert.equal((await alice('GET', '/api/notifications')).body.length, before);

        // But movement resets the clock, so going quiet again is allowed to nag.
        await alice('PATCH', `/api/requests/${id}`, { status: 'in_progress' });
        const again = await alice('POST', '/api/requests/sweep-stale?days=0', {});
        assert.ok(again.body.swept >= 1);
      });

      test('deleting takes the task with it', async () => {
        const res = await bob('POST', '/api/requests', {
          organizationId: orgId,
          title: 'Temporary',
        });
        const taskId = res.body.taskId;
        // Bob raised it; a plain member who didn't cannot cancel someone's order.
        assert.equal((await bob('DELETE', `/api/requests/${res.body.id}`)).status, 204);
        assert.equal((await bob('GET', `/api/tasks/${taskId}`)).status, 404);
      });
    });

    describe('standups', () => {
      let standupId: string;

      test('a standup covers projects, and only its people can see it', async () => {
        // Bob is an org member but holds nothing on this project, so he is not
        // seeded in — a team standup that quietly includes the whole company is
        // the version everybody mutes.
        const created = await alice('POST', '/api/standup', {
          organizationId: orgId,
          title: 'K32C daily',
          projectIds: [orgProjectId],
        });
        assert.equal(created.status, 201);
        standupId = created.body.id;

        const mine = await alice('GET', `/api/standup?organizationId=${orgId}`);
        assert.equal(mine.body.length, 1);
        assert.equal(mine.body[0].title, 'K32C daily');
        assert.equal(mine.body[0].projects[0].id, orgProjectId);

        // Not in it, so it does not exist as far as he is concerned.
        assert.equal((await bob('GET', `/api/standup?organizationId=${orgId}`)).body.length, 0);
        assert.equal((await bob('GET', `/api/standup/${standupId}`)).status, 404);
      });

      test('a plain member cannot start one, and it needs a project', async () => {
        assert.equal(
          (await bob('POST', '/api/standup', {
            organizationId: orgId,
            title: 'Shadow standup',
            projectIds: [orgProjectId],
          })).status,
          403,
        );
        assert.equal(
          (await alice('POST', '/api/standup', {
            organizationId: orgId,
            title: 'Nobody in it',
            projectIds: [],
          })).status,
          400,
        );
      });

      test('posting shows up for the team, and the author is always a person', async () => {
        const posted = await alice('POST', `/api/standup/${standupId}/messages`, {
          content: 'Yesterday: chased the vendor. Today: the K32C wiring.',
        });
        assert.equal(posted.status, 201);
        // Lucid drafts, the person posts.
        assert.equal(posted.body.senderKind, 'human');

        const seen = await alice('GET', `/api/standup/${standupId}`);
        assert.equal(seen.body.messages.length, 1);
        assert.equal(seen.body.messages[0].authorHandle, ALICE.handle);

        assert.equal(
          (await alice('POST', `/api/standup/${standupId}/messages`, { content: '  ' })).status,
          400,
        );
        // An outsider cannot post into it either.
        assert.equal(
          (await bob('POST', `/api/standup/${standupId}/messages`, { content: 'hello' })).status,
          404,
        );
      });

      test('sync pulls in whoever has since been given work on it', async () => {
        const task = await alice('POST', '/api/tasks', {
          title: 'Wire the panel',
          projectId: orgProjectId,
          assigneeId: BOB.id,
          status: 'in_progress',
        });
        assert.equal(task.status, 201);

        const synced = await alice('POST', `/api/standup/${standupId}/sync`, {});
        assert.equal(synced.status, 200);
        assert.equal(synced.body.added, 1);

        // Now he can see it, and it is scoped to this team's work.
        assert.equal((await bob('GET', `/api/standup?organizationId=${orgId}`)).body.length, 1);
        const bobsDraft = await bob('GET', `/api/standup/${standupId}/draft`);
        assert.equal(
          bobsDraft.body.inProgress.some((t: { id: string }) => t.id === task.body.id),
          true,
        );

        // Alice created that task but it is Bob's to do, so it is not her update.
        const alicesDraft = await alice('GET', `/api/standup/${standupId}/draft`);
        assert.equal(
          alicesDraft.body.inProgress.some((t: { id: string }) => t.id === task.body.id),
          false,
        );
      });

      test('a standup never shows up in anyone list of DMs', async () => {
        const dms = await alice('GET', '/api/conversations');
        assert.equal(dms.body.some((d: { id: string }) => d.id === standupId), false);
      });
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

registerComputerPairingTests();
registerJournalSearchTests();
