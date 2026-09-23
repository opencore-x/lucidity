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

describe(
  'Watch capture authorization with real migrations',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let db: (typeof import('../lib/db.js'))['db'];
    let schema: typeof import('@lucidity/db');
    let app: Hono;
    let sessionStatus = 'active',
      sessionUser = 'clerk_alice';
    let sessionExpiry = Date.now() + 90 * 86400_000;
    let calls: {
      userId: string;
      computerId: string;
      phoneDeviceId: string;
      request: Record<string, unknown>;
    }[] = [];
    const token = 'luc_wc_' + 'a'.repeat(64),
      otherToken = 'luc_wc_' + 'b'.repeat(64);
    const computerId = randomUUID(),
      phoneDeviceId = randomUUID();
    before(async () => {
      setTestEnv();
      db = (await import('../lib/db.js')).db;
      schema = await import('@lucidity/db');
      app = new Hono();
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
        c.set('clerk', {
          sessions: {
            async getSession() {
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
      app.onError((error, c) =>
        isAppError(error)
          ? c.json({ code: error.code }, error.statusCode)
          : c.json({ error: 'Unexpected failure' }, 500),
      );
      const { createWatchCaptureRouter } = await import('./watchCapture.js');
      app.route(
        '/api/watch',
        createWatchCaptureRouter({
          bridge: {
            async request(userId, computerId, phoneDeviceId, request) {
              calls.push({ userId, computerId, phoneDeviceId, request });
              return {
                captureId: request.captureId,
                state: 'queued',
                updatedAt: new Date().toISOString(),
              };
            },
          },
        }),
      );
      app.route('/api/tasks', (await import('./tasks.js')).default);
    });
    beforeEach(async () => {
      await resetDatabase(
        db as unknown as { execute: (q: string) => Promise<unknown> },
      );
      for (const [user, name] of [
        [ALICE, 'alice'],
        [BOB, 'bob'],
      ] as const)
        await db
          .update(schema.users)
          .set({
            clerkId: `clerk_${name}`,
            avatarUrl: 'https://example.test/avatar',
          })
          .where(schema.eq(schema.users.id, user.id));
      await db.insert(schema.computers).values({
        userId: ALICE.id,
        id: computerId,
        name: 'Mac',
        pairedAt: new Date(),
        lastSeenAt: new Date(),
      });
      sessionStatus = 'active';
      sessionUser = 'clerk_alice';
      sessionExpiry = Date.now() + 90 * 86400_000;
      calls = [];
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
    ) =>
      request('PUT', '/api/watch/credential', bearer, {
        id,
        token: secret,
        phoneDeviceId,
      });
    const capture = (secret = token, extras = {}) =>
      request('POST', '/api/watch/captures', secret, {
        captureId: randomUUID(),
        audio: { format: 'm4a', base64: 'AQ==' },
        ...extras,
      });

    test('enrollment binds the issuing session, phone and computer; capability is not a general API key', async () => {
      const id = randomUUID();
      const response = await register(id);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const [row] = await db.select().from(schema.watchCaptureCredentials);
      assert.equal(row!.computerId, computerId);
      assert.equal(row!.phoneDeviceId, phoneDeviceId);
      assert.notEqual(row!.keyHash, token);
      assert.ok(row!.expiresAt.getTime() <= Date.now() + 7 * 86400_000);
      assert.equal((await register(id)).status, 200);
      assert.equal((await request('GET', '/api/tasks', token)).status, 401);
      const sent = await capture();
      assert.equal(sent.status, 202);
      assert.equal(calls[0]!.userId, ALICE.id);
      assert.equal(calls[0]!.request.credentialId, id);
      assert.equal(
        (await request('GET', `/api/watch/captures/${randomUUID()}`, token))
          .status,
        200,
      );
    });
    test('anonymous, general API keys and another account cannot enroll or claim a credential', async () => {
      assert.equal(
        (await register(randomUUID(), token, 'anonymous')).status,
        401,
      );
      assert.equal(
        (await register(randomUUID(), token, ALICE.key)).status,
        401,
      );
      const id = randomUUID();
      assert.equal((await register(id)).status, 200);
      sessionUser = 'clerk_bob';
      await db.insert(schema.computers).values({
        userId: BOB.id,
        id: randomUUID(),
        name: 'Other Mac',
        pairedAt: new Date(),
        lastSeenAt: new Date(),
      });
      assert.equal((await register(id, otherToken, 'session-bob')).status, 409);
      assert.equal((await capture(otherToken)).status, 401);
      assert.equal(calls.length, 0);
    });
    test('revoked, expired and mismatched sessions fail before any room delivery', async () => {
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
        .update(schema.watchCaptureCredentials)
        .set({ expiresAt: new Date(0) });
      assert.equal((await capture()).status, 401);
      assert.equal(calls.length, 0);
    });
    test('changing computers requires a new credential instead of redirecting old recordings', async () => {
      const id = randomUUID();
      await register(id);
      await db
        .update(schema.computers)
        .set({ id: randomUUID() })
        .where(schema.eq(schema.computers.userId, ALICE.id));
      assert.equal((await capture()).status, 409);
      assert.equal((await register(id)).status, 409);
      assert.equal((await register(randomUUID(), otherToken)).status, 200);
      assert.equal(calls.length, 0);
    });
    test('self-revoke removes only its credential; arbitrary commands and oversized audio are rejected', async () => {
      await register();
      await register(randomUUID(), otherToken);
      const malformed = await app.request('/api/watch/captures', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: '{broken',
      });
      assert.equal(malformed.status, 400);
      assert.equal(
        (await capture(token, { kind: 'code', prompt: 'not a capture' }))
          .status,
        400,
      );
      assert.equal(
        (
          await capture(token, {
            audio: { format: 'm4a', base64: 'A'.repeat(3_000_000) },
          })
        ).status,
        413,
      );
      assert.equal(
        (await request('DELETE', '/api/watch/credential', token)).status,
        204,
      );
      assert.equal((await capture()).status, 401);
      assert.equal((await capture(otherToken)).status, 202);
      assert.equal(calls.length, 1);
    });
  },
);
