import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';

describe('organization join link', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>;
  let bob: ReturnType<typeof as>;
  let visit: (path: string) => Promise<{ status: number; text: string; headers: Headers }>;
  let org: { id: string; inviteToken: string };

  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js');
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> });
    const { app } = createApp();
    alice = as(app, ALICE);
    bob = as(app, BOB);
    // Whoever opens a shared link has no credentials yet.
    visit = async (path) => {
      const res = await app.request(path);
      return { status: res.status, text: await res.text(), headers: res.headers };
    };
    org = (await alice('POST', '/api/organizations', { name: 'Acme <Labs>' })).body;
  });

  const autoJoin = () =>
    alice('PATCH', `/api/organizations/${org.id}/settings`, { linkJoinMode: 'auto_join' });

  test('the shared page resolves without signing in and hands off to the app', async () => {
    const page = await visit(`/join/${org.inviteToken}`);

    assert.equal(page.status, 200);
    assert.match(page.text, /Join Acme &lt;Labs&gt; on Lucidity/);
    assert.doesNotMatch(page.text, /<Labs>/);
    assert.ok(page.text.includes(`href="lucidity://join/${org.inviteToken}"`));
    assert.match(page.text, /ask to join/);
    // The desktop download cannot join an organization, so don't send people to it.
    assert.doesNotMatch(page.text, /Don’t have the app\? <a/);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  });

  test('the page says join, not ask, when the link admits people directly', async () => {
    await autoJoin();
    const page = await visit(`/join/${org.inviteToken}`);
    assert.match(page.text, /to join\./);
    assert.doesNotMatch(page.text, /ask to join|approves/);
  });

  test('a reset link stops resolving everywhere', async () => {
    await alice('POST', `/api/organizations/${org.id}/invite-link/reset`);

    const page = await visit(`/join/${org.inviteToken}`);
    assert.equal(page.status, 404);
    assert.match(page.text, /invite link isn.{1,6}t valid/);
    assert.doesNotMatch(page.text, /lucidity:\/\/|Acme/);
    assert.equal((await visit(`/api/public/join/${org.inviteToken}`)).status, 404);
    assert.equal((await bob('POST', `/api/organizations/join/${org.inviteToken}`)).status, 404);
  });

  test('the signed-out preview names the organization and nothing about its people', async () => {
    const preview = await visit(`/api/public/join/${org.inviteToken}`);

    assert.equal(preview.status, 200);
    assert.deepEqual(JSON.parse(preview.text), {
      name: 'Acme <Labs>',
      handle: 'acme-labs',
      avatarUrl: null,
      joinMode: 'request',
    });
  });

  test('requesting through the link queues for an admin, who can approve', async () => {
    const first = await bob('POST', `/api/organizations/join/${org.inviteToken}`);
    assert.equal(first.body.status, 'requested');
    const preview = await bob('GET', `/api/organizations/join/${org.inviteToken}`);
    assert.equal(preview.body.requestPending, true);

    const queue = await alice('GET', `/api/organizations/${org.id}/requests`);
    assert.deepEqual(
      queue.body.map((r: { userId: string; source: string }) => [r.userId, r.source]),
      [[BOB.id, 'link']]
    );
    assert.equal(
      (await alice('POST', `/api/organizations/${org.id}/requests/${BOB.id}/approve`)).status,
      201
    );
    assert.equal((await bob('GET', `/api/organizations/${org.id}`)).status, 200);
  });

  test('an auto-join link admits the person directly', async () => {
    await autoJoin();
    const joined = await bob('POST', `/api/organizations/join/${org.inviteToken}`);

    assert.equal(joined.body.status, 'joined');
    assert.equal((await bob('GET', `/api/organizations/${org.id}`)).status, 200);
    assert.equal(
      (await bob('POST', `/api/organizations/join/${org.inviteToken}`)).body.status,
      'already_member'
    );
  });

  for (const mode of ['request', 'auto_join']) {
    test(`a removed member is not told they are back in (${mode})`, async () => {
      await autoJoin();
      await bob('POST', `/api/organizations/join/${org.inviteToken}`);
      await alice('POST', `/api/organizations/${org.id}/members/${BOB.id}/suspend`, {});
      await alice('PATCH', `/api/organizations/${org.id}/settings`, { linkJoinMode: mode });

      const again = await bob('POST', `/api/organizations/join/${org.inviteToken}`);

      assert.equal(again.status, 403);
      assert.match(again.body.error, /removed/);
      assert.equal((await bob('GET', `/api/organizations/${org.id}`)).status, 404);
      assert.deepEqual((await alice('GET', `/api/organizations/${org.id}/requests`)).body, []);
    });
  }
});
