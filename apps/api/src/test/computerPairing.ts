import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { once } from 'node:events';
import WebSocket from 'ws';
import { hasDb, setTestEnv, resetDatabase, ALICE, BOB, CAROL } from './harness.js';

/** Register in the existing DB suite file so its schema reset cannot race ours. */
export function registerComputerPairingTests() {
  describe('guided pairing with Postgres', { skip: !hasDb }, () => {
    let app: Hono;
    let db: typeof import('../lib/db.js').db;
    let getUser: typeof import('../lib/apiKeyAuth.js').getUserByApiKey;
    let injectWebSocket: ReturnType<typeof createNodeWebSocket>['injectWebSocket'];
    before(async () => {
      setTestEnv();
      db = (await import('../lib/db.js')).db;
      await resetDatabase(
        db as unknown as { execute: (q: string) => Promise<unknown> },
      );
      for (const [user, id] of [
        [ALICE, 'clerk_alice'],
        [BOB, 'clerk_bob'],
        [CAROL, 'clerk_carol'],
      ] as const)
        await db.execute(
          `UPDATE users SET clerk_id = '${id}' WHERE id = '${user.id}'`,
        );
      getUser = (await import('../lib/apiKeyAuth.js')).getUserByApiKey;
      const { createComputerPairingRouter } =
        await import('../routes/computerPairing.js');
      const { isAppError } = await import('../lib/errors.js');
      app = new Hono();
      const sockets = createNodeWebSocket({ app });
      injectWebSocket = sockets.injectWebSocket;
      app.use('*', async (c, next) => {
        c.set('clerkAuth', (() => ({
          userId: c.req.header('x-test-user') || null,
        })) as never);
        await next();
      });
      app.onError((e, c) =>
        isAppError(e)
          ? c.json({ error: e.message, code: e.code }, e.statusCode)
          : c.json({ error: e.message }, 500),
      );
      app.route('/computers', createComputerPairingRouter());
      const { computerSetupRouter } = await import('../routes/computerSetup.js');
      const { createRoomHandler } = await import('../room/index.js');
      const { createUpdateHandler } = await import('../room/updates.js');
      app.route('/api/computer-setup', computerSetupRouter);
      app.route('/api/devices', (await import('../routes/accountDevices.js')).default);
      app.get('/api/room', createRoomHandler(sockets.upgradeWebSocket));
      app.get('/api/computer-updates', createUpdateHandler(sockets.upgradeWebSocket));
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
    const begin = async (intent?: { desktop: true } | { setup: { accountId: string; computerId: string } }, priorKey?: string) => {
      const secret = randomBytes(32).toString('hex'),
        key = priorKey ?? 'luc_pc_' + randomBytes(32).toString('hex');
      const sha = (s: string) => createHash('sha256').update(s).digest('hex');
      const r = await call('/begin', {
        name: 'Windows computer',
        secretHash: sha(secret),
        keyHash: sha(key),
        ...intent,
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(JSON.stringify(r.body).includes(secret), false);
      assert.equal(JSON.stringify(r.body).includes(key), false);
      return { ...r.body, secret, key };
    };
    const setup = async (path: string, key?: string, body?: unknown) => {
      const response = await app.request('/api/computer-setup' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', ...(key && { Authorization: 'Bearer ' + key }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
      return { status: response.status, body: await response.json() as any };
    };
    const desktopSignIn = async (issuer = 'clerk_alice') => {
      const requested = await begin({ desktop: true });
      assert.equal((await call('/approve', { code: requested.code }, issuer)).status, 200);
      return requested.key as string;
    };
    const startLocal = (accountId: string, computerId: string) => begin({ setup: { accountId, computerId } });
    const checkpoint = (body: { computerId: string; pairedAt: string }) => ({
      expectedComputerId: body.computerId, expectedPairedAt: body.pairedAt,
    });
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
    it('requires explicitly approved desktop credentials and a pending pairing scoped to the same account', async () => {
      const [alice, bob, local, old] = await Promise.all([
        desktopSignIn(), desktopSignIn('clerk_bob'), startLocal(ALICE.id, 'local-mini'), begin(),
      ]);
      await call('/approve', { code: old.code }, 'clerk_alice');
      assert.equal((await setup('', undefined)).status, 401);
      assert.equal((await setup('', ALICE.key)).status, 401);
      assert.equal((await setup('', old.key)).body.code, 'DESKTOP_SIGN_IN_REQUIRED');
      const input = { expectedComputerId: null, code: local.code };
      assert.equal((await setup('/switch', old.key, input)).status, 403);
      assert.equal((await setup('/switch', bob, input)).status, 410);
      assert.equal((await call('/approve', { code: local.code }, 'clerk_alice')).status, 410);
      assert.equal((await call('/deny', { code: local.code }, 'clerk_bob')).status, 410);
      assert.equal((await call('/poll', { id: local.id, secret: local.secret })).body.status, 'pending');
      const connected = await setup('/switch', alice, input);
      assert.equal(connected.status, 200, JSON.stringify(connected.body));
      assert.equal(connected.body.computerId, 'local-mini');
      assert.equal((await getUser(local.key))?.id, ALICE.id);
      assert.deepEqual((await setup('', bob)).body, {});
      assert.equal((await setup('/switch', alice, input)).status, 409);
      assert.equal((await setup('/disconnect', alice, checkpoint(connected.body))).status, 200);
      assert.equal(await getUser(local.key), null);
    });

    it('serializes competing same-ID replacements and refuses stale versions and replays', async () => {
      const key = await desktopSignIn();
      const first = await startLocal(ALICE.id, 'recovered-windows');
      const result = await setup('/switch', key, { expectedComputerId: null, code: first.code });
      assert.equal(result.status, 200);
      const before = checkpoint(result.body);
      const racers = await Promise.all([startLocal(ALICE.id, before.expectedComputerId), startLocal(ALICE.id, before.expectedComputerId)]);
      const outcomes = await Promise.all(racers.map(row => setup('/switch', key, { ...before, code: row.code })));
      assert.deepEqual(outcomes.map(row => row.status).sort(), [200, 409]);
      const winner = outcomes.find(row => row.status === 200)!;
      const next = checkpoint(winner.body);
      assert.equal(next.expectedComputerId, before.expectedComputerId);
      assert.notEqual(next.expectedPairedAt, before.expectedPairedAt);
      assert.equal((await setup('/disconnect', key, before)).status, 409);
      assert.equal((await setup('/disconnect', key, { expectedComputerId: next.expectedComputerId })).status, 400);
      assert.equal((await setup('/switch', key, { ...next, code: racers[outcomes.indexOf(winner)]!.code })).status, 410);
      assert.equal(await getUser(first.key), null);
      assert.deepEqual((await setup('/disconnect', key, next)).body, {});
      assert.equal((await getUser(key))?.id, ALICE.id);
    });

    it('does not claim an expired setup code or mutate the currently paired computer', async () => {
      const key = await desktopSignIn();
      const first = await startLocal(ALICE.id, 'old-offline');
      const result = await setup('/switch', key, { expectedComputerId: null, code: first.code });
      const old = checkpoint(result.body);
      const expired = await startLocal(ALICE.id, 'expired');
      await db.execute(`UPDATE computer_pairings SET expires_at = now() - interval '1 second' WHERE id = '${expired.id}'`);
      assert.equal((await setup('/switch', key, { ...old, code: expired.code })).status, 410);
      assert.deepEqual(checkpoint((await setup('', key)).body), old);
      assert.equal((await getUser(first.key))?.id, ALICE.id);
      await setup('/disconnect', key, old);
    });

    it('repairs an offline revoked device consistently and reserves fresh standalone approval for its new key', async () => {
      const desktop = await desktopSignIn('clerk_carol');
      const old = await startLocal(CAROL.id, 'replacement-host');
      const connected = await setup('/switch', desktop, { expectedComputerId: null, code: old.code });
      const { computerStore } = await import('../room/computers.js');
      const { hashApiKey } = await import('../lib/apiKeyAuth.js');
      const { assertComputerHost } = await import('../lib/computerHostAuth.js');
      const { registerDevice } = await import('../lib/accountDevices.js');
      const principal = hashApiKey(old.key);
      const roster = await registerDevice(CAROL.id, { principal, authKind: 'credential', legacy: false },
        { installationId: 'replacement-host', name: 'Fixture', kind: 'desktop' }, 'computer');
      const removed = await app.request('/api/devices/' + roster.id, { method: 'DELETE',
        headers: { Authorization: 'Bearer ' + desktop } });
      assert.equal(removed.status, 204);
      assert.deepEqual((await setup('', desktop)).body, {});
      assert.equal(await computerStore.get(CAROL.id), null);
      assert.equal(await getUser(old.key), null);
      assert.equal((await setup('/disconnect', desktop, checkpoint(connected.body))).status, 409);

      const replay = await begin(undefined, old.key);
      assert.equal((await call('/approve', { code: replay.code }, 'clerk_carol')).status, 410);
      const fresh = await begin();
      assert.equal((await call('/approve', { code: fresh.code }, 'clerk_carol')).status, 200);
      assert.equal((await call('/poll', { id: fresh.id, secret: fresh.secret })).body.status, 'approved');
      assert.equal(await computerStore.get(CAROL.id), null);
      await assert.rejects(assertComputerHost(CAROL.id, 'replacement-host', { hash: principal, kind: 'credential' }));
      await assert.rejects(assertComputerHost(CAROL.id, 'replacement-host', { hash: hashApiKey(CAROL.key), kind: 'api-key' }));
      const host = { hash: hashApiKey(fresh.key), kind: 'credential' as const };
      const registered = await computerStore.observe(CAROL.id, 'replacement-host', 'Fixture', host);
      assert.equal((await setup('', desktop)).body.pairedAt, registered.pairedAt);
      assert.notEqual(registered.pairedAt, connected.body.pairedAt);
      const later = await begin();
      assert.equal((await call('/approve', { code: later.code }, 'clerk_carol')).body.code, 'COMPUTER_CHANGED');
      assert.equal(await getUser(later.key), null);
      assert.equal((await setup('/disconnect', desktop, { expectedComputerId: registered.id, expectedPairedAt: registered.pairedAt })).status, 200);
    });

    it('blocks active turns and disconnects a live legacy room and updater without revoking the shared API key', async t => {
      const key = await desktopSignIn('clerk_bob');
      const { computerStore } = await import('../room/computers.js');
      const { computers, eq } = await import('@lucidity/db');
      // This case models an existing account before its first managed connection.
      await db.delete(computers).where(eq(computers.userId, BOB.id));
      const { hashApiKey } = await import('../lib/apiKeyAuth.js');
      const host = { kind: 'api-key' as const, hash: hashApiKey(BOB.key) };
      const computer = await computerStore.observe(BOB.id, 'shared-host', 'Fixture computer', host);
      const expected = { expectedComputerId: computer.id, expectedPairedAt: computer.pairedAt };
      const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
      injectWebSocket(server);
      t.after(() => { server.close(); });
      if (!server.listening) await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const receive = (path: string, token: string) => {
        const socket = new WebSocket(`ws://127.0.0.1:${address.port}${path}`, { headers: { Authorization: 'Bearer ' + token } });
        const frames: any[] = [];
        socket.on('message', data => frames.push(JSON.parse(data.toString())));
        t.after(() => { socket.terminate(); });
        return { socket, frames };
      };
      const until = async (check: () => boolean) => {
        for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10));
        assert.ok(check(), 'expected fixture WebSocket frame');
      };
      const roomPath = '/api/room?role=daemon&device=shared-host';
      const desktopAsHost = receive(roomPath, key);
      assert.equal((await once(desktopAsHost.socket, 'close'))[0], 4401);
      const room = receive(roomPath, BOB.key);
      const updates = receive('/api/computer-updates?role=supervisor&device=shared-host&protocol=1', BOB.key);
      const phone = receive('/api/room?role=phone&device=desktop', key);
      await until(() => phone.frames.some(f => f.type === 'presence' && f.daemonConnected && f.computer?.id === 'shared-host'));
      await until(() => updates.frames.some(f => f.type === 'update_connected'));
      assert.equal((await setup('', key)).body.sharedCredential, true);
      phone.socket.send(JSON.stringify({ kind: 'code', id: 'fixture-live-turn' }));
      await until(() => room.frames.some(f => f.id === 'fixture-live-turn'));
      assert.equal((await setup('', key)).body.activeWork, true);
      assert.equal((await setup('/disconnect', key, expected)).body.code, 'COMPUTER_BUSY');
      room.socket.send(JSON.stringify({ type: 'done', requestId: 'fixture-live-turn' }));
      await until(() => phone.frames.some(f => f.type === 'done'));
      const roomClosed = once(room.socket, 'close'), updatesClosed = once(updates.socket, 'close');
      assert.deepEqual((await setup('/disconnect', key, expected)).body, {});
      assert.equal((await roomClosed)[0], 4401);
      assert.equal((await updatesClosed)[0], 4401);
      await until(() => phone.frames.some(f => f.type === 'presence' && f.daemonConnected === false && f.computer === null));
      assert.equal(phone.socket.readyState, WebSocket.OPEN);
      assert.equal((await getUser(BOB.key))?.id, BOB.id);
      const blocked = receive(roomPath, BOB.key);
      assert.equal((await once(blocked.socket, 'close'))[0], 4401);
      const blockedClient = receive('/api/room?role=phone&device=retired-host', BOB.key);
      assert.equal((await once(blockedClient.socket, 'close'))[0], 4401);
      assert.equal(await computerStore.get(BOB.id), null);

      const replacement = await startLocal(BOB.id, 'shared-host');
      const installed = await setup('/switch', key, { expectedComputerId: null, code: replacement.code });
      assert.equal(installed.status, 200);
      await until(() => phone.frames.some(f => f.type === 'presence' && f.daemonConnected === false &&
        f.computer?.pairedAt === installed.body.pairedAt));
      const wrongId = receive('/api/room?role=daemon&device=other-host', replacement.key);
      assert.equal((await once(wrongId.socket, 'close'))[0], 4401);
      const connected = receive(roomPath, replacement.key);
      await until(() => phone.frames.some(f => f.type === 'presence' && f.daemonConnected === true &&
        f.computer?.pairedAt === installed.body.pairedAt));
      assert.equal(connected.socket.readyState, WebSocket.OPEN);
      const { registerDevice } = await import('../lib/accountDevices.js');
      const device = await registerDevice(BOB.id, { principal: hashApiKey(replacement.key), authKind: 'credential', legacy: false },
        { installationId: 'shared-host', name: 'Fixture', kind: 'desktop' }, 'computer');
      const removal = await app.request('/api/devices/' + device.id, { method: 'DELETE',
        headers: { Authorization: 'Bearer ' + key } });
      assert.equal(removal.status, 204);
      await until(() => phone.frames.at(-1)?.type === 'presence' && !phone.frames.at(-1).daemonConnected && phone.frames.at(-1).computer === null);
      assert.deepEqual((await setup('', key)).body, {});
      const standalone = await begin();
      assert.equal((await call('/approve', { code: standalone.code }, 'clerk_bob')).status, 200);
      assert.deepEqual((await setup('', key)).body, {});
      const recovered = receive(roomPath, standalone.key);
      await until(() => phone.frames.at(-1)?.type === 'presence' && phone.frames.at(-1).daemonConnected &&
        phone.frames.at(-1).computer?.id === 'shared-host' &&
        phone.frames.at(-1).computer?.pairedAt !== installed.body.pairedAt);
      assert.equal(recovered.socket.readyState, WebSocket.OPEN);
    });
  });
}
