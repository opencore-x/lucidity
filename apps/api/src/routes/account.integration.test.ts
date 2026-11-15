import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import {
  ALICE,
  BOB,
  hasDb,
  setTestEnv,
  resetDatabase,
} from '../test/harness.js';
import { isAppError } from '../lib/errors.js';
import { resetRateLimits } from '../lib/rateLimit.js';

describe(
  'account deletion with real migrations',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let db: (typeof import('../lib/db.js'))['db'];
    let s: typeof import('@lucidity/db');
    let app: Hono;
    let fresh = true;
    let active = true;
    let clerkReads = 0;
    before(async () => {
      setTestEnv();
      process.env.CLERK_LEGACY_SECRET_KEY = 'sk_test_legacy';
      db = (await import('../lib/db.js')).db;
      s = await import('@lucidity/db');
      app = new Hono();
      app.use('*', async (c, next) => {
        const key = c.req.header('Authorization');
        const who =
          key === 'Bearer alice-session'
            ? 'alice'
            : key === 'Bearer bob-session'
              ? 'bob'
              : null;
        c.set('clerkAuth', (() =>
          who
            ? {
                userId: `clerk_${who}`,
                sessionId: `session_${who}`,
                has: () => fresh,
              }
            : null) as unknown as typeof c.var.clerkAuth);
        c.set('clerk', {
          sessions: {
            getSession: async () => ({
              userId: `clerk_${who}`,
              status: active ? 'active' : 'revoked',
              expireAt: Date.now() + 60000,
            }),
          },
          users: {
            getUser: async () => {
              clerkReads++;
              throw new Error('Deleted identity must not be loaded');
            },
          },
        } as unknown as typeof c.var.clerk);
        await next();
      });
      app.onError((e, c) =>
        isAppError(e)
          ? c.json({ code: e.code }, e.statusCode)
          : c.json({ error: String(e) }, 500),
      );
      app.route('/api/account', (await import('./account.js')).default);
      app.route('/api/users', (await import('./users.js')).default);
    });
    beforeEach(async () => {
      await resetDatabase(
        db as unknown as { execute: (q: string) => Promise<unknown> },
      );
      for (const user of [ALICE, BOB])
        await db
          .update(s.users)
          .set({
            clerkId: `clerk_${user.handle}`,
            avatarUrl: 'https://example.test/avatar',
          })
          .where(s.eq(s.users.id, user.id));
      fresh = active = true;
      clerkReads = 0;
      resetRateLimits();
    });
    const request = (
      body: unknown = { confirmation: ALICE.email },
      bearer = 'alice-session',
    ) =>
      app.request('/api/account/deletion', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    const remaining = async (id = ALICE.id) =>
      (await db.select().from(s.users).where(s.eq(s.users.id, id))).length;
    async function project(
      owner = ALICE.id,
      organizationId: string | null = null,
    ) {
      const id = randomUUID();
      await db
        .insert(s.projects)
        .values({
          id,
          userId: owner,
          name: 'Synthetic project',
          organizationId,
        });
      return id;
    }
    async function task(
      projectId: string | null,
      owner = ALICE.id,
      parentTaskId: string | null = null,
    ) {
      const id = randomUUID();
      await db
        .insert(s.tasks)
        .values({
          id,
          userId: owner,
          title: 'Synthetic task',
          projectId,
          parentTaskId,
        });
      return id;
    }
    test('requires a person, exact typed email, active session and recent verification', async () => {
      assert.equal((await request(undefined, ALICE.key)).status, 401);
      assert.equal((await request(undefined, 'unknown')).status, 401);
      for (const confirmation of [
        '',
        'DELETE',
        BOB.email,
        ALICE.email.toUpperCase(),
        ALICE.email + ' ',
      ]) {
        resetRateLimits();
        assert.equal((await request({ confirmation })).status, 400);
      }
      resetRateLimits();
      active = false;
      assert.equal((await request()).status, 401);
      active = true;
      fresh = false;
      const result = await request();
      assert.equal(result.status, 403);
      assert.equal((await result.json()).code, 'REVERIFICATION_REQUIRED');
      assert.equal(await remaining(), 1);
      assert.equal((await db.select().from(s.accountDeletions)).length, 0);
    });
    test('deletes personal data, credentials and migrated journal originals; preserves another account', async () => {
      const p = await project();
      const t = await task(p);
      await task(null);
      const bobTask = await task(null, BOB.id);
      await db
        .insert(s.computerCredentials)
        .values({
          id: randomUUID(),
          userId: ALICE.id,
          name: 'Mac',
          keyHash: 'a'.repeat(64),
        });
      await db
        .insert(s.computers)
        .values({ userId: ALICE.id, id: 'mac', name: 'Mac' });
      await db
        .insert(s.cardPreferences)
        .values({ userId: ALICE.id, config: {} });
      const day = randomUUID();
      await db
        .insert(s.journalDays)
        .values({ id: day, userId: ALICE.id, localDate: '2026-09-29' });
      await db
        .insert(s.journalSegments)
        .values({
          id: randomUUID(),
          userId: ALICE.id,
          dayId: day,
          transcript: 'Private',
          source: 'typed',
          capturedAt: new Date(),
        });
      await db
        .insert(s.journalStorageState)
        .values({
          userId: ALICE.id,
          mode: 'migrating',
          migrationId: randomUUID(),
        });
      await db
        .insert(s.comments)
        .values({
          id: randomUUID(),
          userId: ALICE.id,
          taskId: t,
          content: 'Private comment',
        });
      const response = await request({
        confirmation: ALICE.email,
        userId: BOB.id,
      });
      assert.equal(response.status, 202, await response.text());
      assert.equal(await remaining(), 0);
      assert.equal(await remaining(BOB.id), 1);
      for (const table of [
        s.computers,
        s.computerCredentials,
        s.cardPreferences,
        s.journalDays,
        s.journalSegments,
      ]) {
        assert.equal((await db.select().from(table)).length, 0);
      }
      assert.deepEqual(
        (await db.select().from(s.tasks)).map((t) => t.id),
        [bobTask],
      );
      const keyResponse = await app.request('/api/users/me', {
        headers: { Authorization: `Bearer ${ALICE.key}` },
      });
      assert.equal(keyResponse.status, 401);
    });
    test('blocks shared personal projects and rolls back without a deletion receipt', async () => {
      const p = await project();
      await db
        .insert(s.projectMembers)
        .values({ id: randomUUID(), projectId: p, userId: BOB.id });
      assert.equal((await request()).status, 409);
      assert.equal(await remaining(), 1);
      assert.equal((await db.select().from(s.accountDeletions)).length, 0);
      await db.delete(s.projectMembers);
      await task(p, BOB.id);
      assert.equal((await request()).status, 409);
    });
    test('requires another org owner and anonymizes shared authorship without removing collaborators work', async () => {
      const org = randomUUID();
      await db
        .insert(s.organizations)
        .values({
          id: org,
          name: 'Team',
          handle: 'team',
          createdBy: ALICE.id,
          inviteToken: randomUUID(),
        });
      await db
        .insert(s.organizationMembers)
        .values({
          id: randomUUID(),
          organizationId: org,
          userId: ALICE.id,
          role: 'owner',
        });
      assert.equal((await request()).status, 409);
      await db
        .insert(s.organizationMembers)
        .values({
          id: randomUUID(),
          organizationId: org,
          userId: BOB.id,
          role: 'owner',
          invitedBy: ALICE.id,
        });
      const p = await project(ALICE.id, org);
      const t = await task(p);
      const child = await task(p, BOB.id, t);
      const comment = randomUUID();
      await db
        .insert(s.comments)
        .values({
          id: comment,
          userId: BOB.id,
          taskId: t,
          content: 'Keep my contribution',
        });
      const response = await request();
      assert.equal(response.status, 202, await response.text());
      assert.equal(await remaining(), 0);
      const tasks = await db.select().from(s.tasks);
      assert.equal(tasks.length, 2);
      assert.equal(tasks.find((row) => row.id === child)?.userId, BOB.id);
      assert.equal(
        tasks.find((row) => row.id === t)?.userId,
        '00000000-0000-0000-0000-000000000442',
      );
      assert.equal(
        (await db.select().from(s.comments))[0]?.content,
        'Keep my contribution',
      );
      assert.equal(
        (await db.select().from(s.organizationMembers))[0]?.invitedBy,
        null,
      );
    });
    for (const method of ['GET', 'POST']) {
      test(`${method} deletion accepts a receipt committed during user lookup`, async (t) => {
        const select = db.select;
        let deletedDuringLookup = false;
        t.mock.method(db, 'select', (...args: unknown[]) => {
          const query = Reflect.apply(select, db, args);
          const from = query.from;
          t.mock.method(query, 'from', (table: unknown) => {
            const result = Reflect.apply(from, query, [table]) as {
              where: (...conditions: unknown[]) => Promise<unknown>;
            };
            if (table === s.users && !deletedDuringLookup) {
              const where = result.where;
              t.mock.method(result, 'where', async (...conditions: unknown[]) => {
                deletedDuringLookup = true;
                await db.execute(s.sql`SELECT delete_lucidity_account(${ALICE.id}::uuid, ${ALICE.email}::text)`);
                return Reflect.apply(where, result, conditions);
              });
            }
            return result;
          });
          return query;
        });
        const response = method === 'POST' ? await request() : await app.request('/api/account/deletion', {
          headers: { Authorization: 'Bearer alice-session' },
        });
        assert.ok(deletedDuringLookup);
        assert.equal(response.status, 202, await response.text());
        assert.equal(await remaining(), 0);
        assert.equal(clerkReads, 0);
      });
    }
    test('retries both Clerk instances, erases identity IDs after completion and refuses stale-token recreation', async () => {
      await db
        .update(s.users)
        .set({ legacyClerkId: 'old_alice' })
        .where(s.eq(s.users.id, ALICE.id));
      const responses = await Promise.all([request(), request()]);
      for (const response of responses)
        assert.equal(response.status, 202, await response.text());
      const { processAccountDeletions } =
        await import('../lib/accountDeletion.js');
      const calls: string[] = [];
      await processAccountDeletions(async (id, legacy, checkpoint) => {
        calls.push(`${legacy}:${id}`);
        await checkpoint.save({ prepared: true, tokens: [], clientId: legacy ? 'old-client' : 'new-client' });
        if (!legacy) throw new Error('Provider temporarily unavailable');
      });
      assert.deepEqual(calls, ['true:old_alice', 'false:clerk_alice']);
      const [failed] = await db.select().from(s.accountDeletions);
      assert.equal(failed?.completedAt, null);
      assert.equal(failed?.providerCleanup.current?.clientId, 'new-client');
      assert.equal(failed?.providerCleanup.legacy?.clientId, 'old-client');
      await db.update(s.accountDeletions).set({ nextAttemptAt: new Date(0) });
      await processAccountDeletions(async (id, legacy, checkpoint) => {
        calls.push(`${legacy}:${id}`);
        assert.equal(checkpoint.state?.clientId, legacy ? 'old-client' : 'new-client');
      });
      const [finished] = await db.select().from(s.accountDeletions);
      assert.ok(finished?.completedAt);
      assert.equal(finished?.clerkId, null);
      assert.equal(finished?.legacyClerkId, null);
      assert.deepEqual(finished?.providerCleanup, {});
      assert.equal((await request()).status, 202);
      const receipt = await app.request('/api/account/deletion', {
        headers: { Authorization: 'Bearer alice-session' },
      });
      assert.equal(receipt.status, 202);
      assert.deepEqual(await receipt.json(), {
        status: 'accepted', userId: ALICE.id,
      });
      const response = await app.request('/api/users/me', {
        headers: { Authorization: 'Bearer alice-session' },
      });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).code, 'ACCOUNT_DELETED');
      assert.equal(clerkReads, 0);
      for (const clerkId of ['clerk_alice', 'old_alice']) {
        await assert.rejects(
          db
            .insert(s.users)
            .values({
              id: randomUUID(),
              clerkId,
              email: 'new@example.test',
              name: 'Must not resurrect',
            }),
        );
      }
      // A new identity using the old email is a fresh, empty account.
      await db
        .insert(s.users)
        .values({
          id: randomUUID(),
          clerkId: 'new_identity',
          email: ALICE.email,
          name: 'New account',
        });
    });
  },
);
