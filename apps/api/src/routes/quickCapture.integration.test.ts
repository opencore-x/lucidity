import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import {
  ALICE,
  BOB,
  as,
  hasDb,
  setTestEnv,
  resetDatabase,
} from '../test/harness.js';
import { isAppError } from '../lib/errors.js';

describe(
  'native quick capture with real migrations',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let db: (typeof import('../lib/db.js'))['db'];
    let schema: typeof import('@lucidity/db');
    let app: Hono;
    let sessionStatus = 'active';
    let sessionUser = 'clerk_alice';
    let sessionExpiry = Date.now() + 90 * 86400_000;
    let sessionError: unknown;
    let legacy = false;
    const token = 'luc_qc_' + 'a'.repeat(64);
    const otherToken = 'luc_qc_' + 'b'.repeat(64);
    const root = '/api/quick-capture';

    before(async () => {
      setTestEnv();
      db = (await import('../lib/db.js')).db;
      schema = await import('@lucidity/db');
      app = new Hono();
      // Model only the verified Clerk middleware boundary; exercise real user,
      // credential, session authorization and SQL inside every route.
      app.use('*', async (c, next) => {
        const bearer = c.req.header('Authorization');
        const who =
          bearer === 'Bearer session-alice'
            ? 'alice'
            : bearer === 'Bearer session-bob'
              ? 'bob'
              : null;
        c.set('clerkAuth', (() =>
          who
            ? { userId: `clerk_${who}`, sessionId: `session_${who}` }
            : null) as typeof c.var.clerkAuth);
        c.set('legacyClerkAuth', legacy);
        c.set('clerk', {
          sessions: {
            async getSession() {
              if (sessionError) throw sessionError;
              return {
                status: sessionStatus,
                userId: sessionUser,
                expireAt: sessionExpiry,
              };
            },
          },
        } as unknown as typeof c.var.clerk);
        await next();
      });
      app.onError((e, c) => {
        if (isAppError(e)) return c.json({ error: e.code }, e.statusCode);
        console.error(e);
        return c.json({ error: 'unexpected' }, 500);
      });
      app.route(root, (await import('./quickCapture.js')).default);
      app.route('/api/tasks', (await import('./tasks.js')).default);
    });
    beforeEach(async () => {
      await resetDatabase(
        db as unknown as { execute: (query: string) => Promise<unknown> },
        { betaAccess: false },
      );
      for (const [user, name] of [
        [ALICE, 'alice'],
        [BOB, 'bob'],
      ] as const) {
        await db
          .update(schema.users)
          .set({
            clerkId: `clerk_${name}`,
            avatarUrl: 'https://example.test/avatar',
          })
          .where(schema.eq(schema.users.id, user.id));
      }
      sessionStatus = 'active';
      sessionUser = 'clerk_alice';
      sessionExpiry = Date.now() + 90 * 86400_000;
      sessionError = undefined;
      legacy = false;
    });
    const request = (
      method: string,
      path: string,
      bearer: string,
      body?: unknown,
    ) =>
      app.request(path, {
        method,
        headers: {
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const register = (
      id = randomUUID(),
      secret = token,
      bearer = 'session-alice',
    ) => request('PUT', root + '/credential', bearer, { id, token: secret });
    const capture = (
      operationId = randomUUID(),
      title = 'Buy milk',
      secret = token,
    ) => request('POST', root + '/tasks', secret, { operationId, title });

    test('eligible shortcut retries preserve capture time and enqueue analysis exactly once', async () => {
      await register();
      await db.insert(schema.featureGrants).values({
        id: randomUUID(), userId: ALICE.id, feature: 'smart_capture',
        source: 'complimentary', monthlyLimit: 50, reason: 'Test access',
      });
      const context = { capturedAt: '2026-09-23T17:00:00Z', timeZone: 'Asia/Kolkata', source: 'shortcut' };
      const body = { operationId: randomUUID(), title: 'Walk Sunday at 6 pm', captureContext: context };
      const responses = await Promise.all(Array.from({ length: 5 }, () => request('POST', root + '/tasks', token, body)));
      for (const response of responses) assert.equal(response.status, 200);
      const rows = await db.select().from(schema.tasks);
      assert.equal(rows.length, 1);
      assert.deepEqual(rows[0]!.captureContext, context);
      const jobs = await db.select().from(schema.captureJobs);
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0]!.taskId, rows[0]!.id);
      assert.equal(jobs[0]!.status, 'pending');
      assert.equal((await request('POST', root + '/tasks', token, {
        ...body, captureContext: { ...context, timeZone: 'UTC' },
      })).status, 409);
    });

    test('normal sign-in provisions a hashed, expiring capability without changing the API key', async () => {
      const start = Date.now();
      const id = randomUUID();
      const response = await register(id);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      const body = await response.json();
      assert.equal(body.id, id);
      assert.ok(
        body.expiresAt >= start + 29 * 86400_000 &&
          body.expiresAt <= Date.now() + 30 * 86400_000,
      );
      const [row] = await db.select().from(schema.quickCaptureCredentials);
      assert.equal(row!.userId, ALICE.id);
      assert.notEqual(row!.keyHash, token);
      assert.equal(row!.keyHash.length, 64);
      assert.equal((await as(app, ALICE)('GET', '/api/tasks')).status, 200);
      assert.equal((await register(id)).status, 200);
      assert.equal(
        (await db.select().from(schema.quickCaptureCredentials)).length,
        1,
      );
      assert.equal((await register(randomUUID())).status, 409);
    });

    test('enrollment requires a current Clerk session; API keys, legacy sessions and strangers cannot claim it', async () => {
      assert.equal(
        (await register(randomUUID(), token, ALICE.key)).status,
        401,
      );
      assert.equal(
        (await register(randomUUID(), token, 'anonymous')).status,
        401,
      );
      legacy = true;
      assert.equal((await register()).status, 401);
      legacy = false;
      const id = randomUUID();
      assert.equal((await register(id)).status, 200);
      sessionUser = 'clerk_bob';
      assert.equal((await register(id, otherToken, 'session-bob')).status, 409);
      const [row] = await db.select().from(schema.quickCaptureCredentials);
      assert.equal(row!.userId, ALICE.id);
    });

    test('capability only creates personal Inbox tasks and cannot access general task APIs', async () => {
      await register();
      assert.equal((await request('GET', '/api/tasks', token)).status, 401);
      assert.equal(
        (await request('POST', '/api/tasks', token, { title: 'Not allowed' }))
          .status,
        401,
      );
      for (const extra of [
        { userId: BOB.id },
        { projectId: randomUUID() },
        { assigneeId: BOB.id },
        { status: 'completed' },
      ]) {
        assert.equal(
          (
            await request('POST', root + '/tasks', token, {
              operationId: randomUUID(),
              title: 'Bad',
              ...extra,
            })
          ).status,
          400,
        );
      }
      assert.equal((await capture(randomUUID(), '   ')).status, 400);
      assert.equal((await capture(randomUUID(), 'x'.repeat(501))).status, 400);
      const response = await capture(randomUUID(), '  Personal task\n ');
      assert.equal(response.status, 200);
      const [task] = await db.select().from(schema.tasks);
      assert.equal(task!.id, (await response.json()).id);
      assert.equal(task!.userId, ALICE.id);
      assert.equal(task!.projectId, null);
      assert.equal(task!.title, 'Personal task');
      const stored = await db.execute(schema.sql`select capture_context is null as absent from tasks where id = ${task!.id}::uuid`);
      assert.equal((stored as unknown as { rows: { absent: boolean }[] }).rows[0]?.absent, true);
      assert.equal(response.headers.get('X-Lucidity-Capture-Context'), '1');
      const invalid = await capture(randomUUID(), '');
      assert.equal(invalid.status, 400);
      assert.equal(invalid.headers.get('X-Lucidity-Capture-Context'), '1');
    });

    test('concurrent retries create one task and cannot recreate it after deletion', async () => {
      await register();
      const op = randomUUID();
      const responses = await Promise.all(
        Array.from({ length: 6 }, () => capture(op)),
      );
      for (const response of responses) assert.equal(response.status, 200);
      const ids = await Promise.all(
        responses.map(async (r) => (await r.json()).id),
      );
      assert.equal(new Set(ids).size, 1);
      assert.equal((await db.select().from(schema.tasks)).length, 1);
      assert.equal((await capture(op, 'Different task')).status, 409);
      await db.delete(schema.tasks).where(schema.eq(schema.tasks.id, ids[0]));
      assert.equal((await (await capture(op)).json()).id, ids[0]);
      assert.equal((await db.select().from(schema.tasks)).length, 0);
    });

    test('expired capability, remote sign-out and session mismatch all fail closed', async () => {
      await register();
      sessionStatus = 'revoked';
      assert.equal((await capture()).status, 401);
      sessionStatus = 'active';
      sessionUser = 'clerk_bob';
      assert.equal((await capture()).status, 401);
      sessionUser = 'clerk_alice';
      sessionExpiry = Date.now() - 1000;
      assert.equal((await capture()).status, 401);
      sessionExpiry = Date.now() + 86400_000;
      await db
        .update(schema.quickCaptureCredentials)
        .set({ expiresAt: new Date(0) });
      assert.equal((await capture()).status, 401);
      assert.equal((await db.select().from(schema.tasks)).length, 0);
    });

    test('Clerk outage is retryable without saving anything; deleted session is unauthorized', async () => {
      await register();
      sessionError = new Error('test outage');
      assert.equal((await capture()).status, 503);
      sessionError = { status: 404 };
      assert.equal((await capture()).status, 401);
      assert.equal((await db.select().from(schema.tasks)).length, 0);
    });

    test('expiry is bounded by Clerk and self-revoke only removes this device credential', async () => {
      sessionExpiry = Date.now() + 3600_000;
      assert.equal((await (await register()).json()).expiresAt, sessionExpiry);
      await register(randomUUID(), otherToken);
      assert.equal(
        (await request('DELETE', root + '/credential', token)).status,
        204,
      );
      assert.equal((await capture()).status, 401);
      assert.equal(
        (await capture(randomUUID(), 'Other device', otherToken)).status,
        200,
      );
      assert.equal(
        (await request('DELETE', root + '/credential', token)).status,
        204,
      );
      assert.equal(
        (await db.select().from(schema.quickCaptureCredentials)).length,
        1,
      );
    });

    test('real application middleware lets capabilities reach their scoped route', async () => {
      const realApp = (await import('../app.js')).createApp().app;
      const response = await realApp.request(root + '/tasks', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          operationId: randomUUID(),
          title: 'Missing enrollment',
        }),
      });
      assert.equal(response.status, 401);
      assert.equal(
        (await response.json()).error,
        'Open Lucidity and sign in to enable Add Task.',
      );
    });
  },
);
