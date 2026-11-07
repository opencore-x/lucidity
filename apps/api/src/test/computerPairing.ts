import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { hasDb, setTestEnv, resetDatabase, ALICE, BOB } from './harness.js';

/** Register in the existing DB suite file so its schema reset cannot race ours. */
export function registerComputerPairingTests() {
  describe('guided pairing with Postgres', { skip: !hasDb }, () => {
    let app: Hono;
    let db: typeof import('../lib/db.js').db;
    let getUser: typeof import('../lib/apiKeyAuth.js').getUserByApiKey;
    before(async () => {
      setTestEnv();
      db = (await import('../lib/db.js')).db;
      await resetDatabase(
        db as unknown as { execute: (q: string) => Promise<unknown> },
      );
      for (const [user, id] of [
        [ALICE, 'clerk_alice'],
        [BOB, 'clerk_bob'],
      ] as const)
        await db.execute(
          `UPDATE users SET clerk_id = '${id}' WHERE id = '${user.id}'`,
        );
      getUser = (await import('../lib/apiKeyAuth.js')).getUserByApiKey;
      const { createComputerPairingRouter } =
        await import('../routes/computerPairing.js');
      const { isAppError } = await import('../lib/errors.js');
      app = new Hono();
      app.use('*', async (c, next) => {
        c.set('clerkAuth', (() => ({
          userId: c.req.header('x-test-user') || null,
        })) as never);
        await next();
      });
      app.onError((e, c) =>
        isAppError(e)
          ? c.json({ error: e.message }, e.statusCode)
          : c.json({ error: e.message }, 500),
      );
      app.route('/computers', createComputerPairingRouter());
    });
    const call = async (
      path: string,
      body?: unknown,
      user?: string,
      method = 'POST',
      key?: string,
    ) => {
      const r = await app.request('/computers' + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(user ? { 'x-test-user': user } : {}),
          ...(key ? { Authorization: 'Bearer ' + key } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        status: r.status,
        body: r.status === 204 ? null : ((await r.json()) as any),
      };
    };
    const begin = async () => {
      const secret = randomBytes(32).toString('hex'),
        key = 'luc_pc_' + randomBytes(32).toString('hex');
      const sha = (s: string) => createHash('sha256').update(s).digest('hex');
      const r = await call('/begin', {
        name: 'Windows computer',
        secretHash: sha(secret),
        keyHash: sha(key),
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(JSON.stringify(r.body).includes(secret), false);
      assert.equal(JSON.stringify(r.body).includes(key), false);
      return { ...r.body, secret, key };
    };
    it('a desktop revokes only its own key after the pairing proof has been pruned', async () => {
      const alice = await begin(), bob = await begin();
      await call('/approve', { code: alice.code }, 'clerk_alice');
      await call('/approve', { code: bob.code }, 'clerk_bob');
      await db.execute(`DELETE FROM computer_pairings WHERE id = '${alice.id}'`);
      assert.equal((await getUser(alice.key))?.id, ALICE.id);
      assert.equal((await call('/disconnect', undefined, undefined, 'POST', ALICE.key)).status, 401);
      assert.equal((await call('/disconnect', { id: bob.id }, undefined, 'POST', alice.key)).status, 204);
      assert.equal(await getUser(alice.key), null);
      assert.equal((await getUser(bob.key))?.id, BOB.id);
      assert.equal((await call('/disconnect', undefined, undefined, 'POST', alice.key)).status, 204);
    });
    it('returns JSON 413 for oversized fixed-length and streamed requests', async () => {
      const body = JSON.stringify({ name: 'x'.repeat(2100) });
      for (const contentLength of [true, false]) {
        const response = await app.request('/computers/begin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(contentLength
              ? { 'Content-Length': String(Buffer.byteLength(body)) }
              : {}),
          },
          body,
        });
        assert.equal(response.status, 413);
        assert.equal(response.headers.get('Cache-Control'), 'no-store');
        assert.deepEqual(await response.json(), {
          error: 'Connection request is too large.',
          code: 'PAYLOAD_TOO_LARGE',
        });
      }
      const malformed = await app.request('/computers/begin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      });
      assert.equal(malformed.status, 400);
      assert.equal(
        (await malformed.json()).error,
        'Invalid connection request.',
      );
    });
    it('requires a human session and rejects API-key approval', async () => {
      const p = await begin();
      assert.equal((await call('/inspect', { code: p.code })).status, 401);
      for (const user of [undefined, 'clerk_alice'])
        assert.equal(
          (await call('/approve', { code: p.code }, user, 'POST', ALICE.key))
            .status,
          401,
        );
      assert.equal(
        (await call('/poll', { id: p.id, secret: p.secret })).body.status,
        'pending',
      );
      assert.equal(await getUser(p.key), null);
    });
    it('preserves the legacy key and isolates replay, polling and revocation', async () => {
      const p = await begin();
      assert.equal(
        (await call('/approve', { code: p.code }, 'clerk_alice')).status,
        200,
      );
      assert.equal((await getUser(p.key))?.id, ALICE.id);
      assert.equal((await getUser(ALICE.key))?.id, ALICE.id);
      assert.equal(
        (await call('/approve', { code: p.code }, 'clerk_bob')).status,
        410,
      );
      assert.equal(
        (await call('/poll', { id: p.id, secret: '0'.repeat(64) })).status,
        410,
      );
      assert.equal(
        (await call('/poll', { id: p.id, secret: p.secret })).body.account
          .email,
        ALICE.email,
      );
      await call('/' + p.id, undefined, 'clerk_bob', 'DELETE');
      assert.equal((await getUser(p.key))?.id, ALICE.id);
      await call('/' + p.id, undefined, 'clerk_alice', 'DELETE');
      assert.equal(await getUser(p.key), null);
      assert.equal((await getUser(ALICE.key))?.id, ALICE.id);
      assert.equal(
        (await call('/poll', { id: p.id, secret: p.secret })).status,
        410,
      );
    });
    it('permits exactly one concurrent account approval', async () => {
      const p = await begin();
      const r = await Promise.all(
        ['clerk_alice', 'clerk_bob'].map((u) =>
          call('/approve', { code: p.code }, u),
        ),
      );
      assert.deepEqual(r.map((v) => v.status).sort(), [200, 410]);
      assert.equal(
        (await getUser(p.key))?.id,
        r[0]!.status === 200 ? ALICE.id : BOB.id,
      );
    });
    it('rejects expired and declined requests', async () => {
      const p = await begin();
      await db.execute(
        `UPDATE computer_pairings SET expires_at = now() - interval '1 second' WHERE id = '${p.id}'`,
      );
      assert.equal(
        (await call('/approve', { code: p.code }, 'clerk_alice')).status,
        410,
      );
      assert.equal(
        (await call('/poll', { id: p.id, secret: p.secret })).status,
        410,
      );
      const q = await begin();
      await call('/deny', { code: q.code }, 'clerk_alice');
      assert.equal(
        (await call('/approve', { code: q.code }, 'clerk_alice')).status,
        410,
      );
      assert.equal(await getUser(q.key), null);
    });
    it('cancels only with the polling secret; management never returns secrets', async () => {
      const p = await begin();
      await call('/approve', { code: p.code }, 'clerk_alice');
      await call('/cancel', { id: p.id, secret: '0'.repeat(64) });
      assert.equal((await getUser(p.key))?.id, ALICE.id);
      const listed = await call('', undefined, 'clerk_alice', 'GET');
      for (const item of listed.body)
        assert.deepEqual(Object.keys(item).sort(), [
          'createdAt',
          'id',
          'lastUsedAt',
          'name',
        ]);
      await call('/cancel', { id: p.id, secret: p.secret });
      assert.equal(await getUser(p.key), null);
      assert.equal((await getUser(ALICE.key))?.id, ALICE.id);
    });
  });
}
