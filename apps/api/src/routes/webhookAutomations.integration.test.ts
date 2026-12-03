import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { test } from 'node:test';
import { Webhook } from 'standardwebhooks';
import { uuidv7 } from 'uuidv7';
import { ALICE, BOB, as, hasDb, resetDatabase, setTestEnv } from '../test/harness.js';

test('signed webhook rules verify, alert once, and isolate Activity and pushes by owner', { skip: !hasDb }, async t => {
  setTestEnv();
  process.env.WEBHOOK_AUTOMATION_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.REMINDER_PUSH_ENABLED = 'true';
  const { db } = await import('../lib/db.js');
  const { users, reminderDevices, eq } = await import('@lucidity/db');
  await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
  const app = (await import('../app.js')).createApp().app;
  const alice = as(app, ALICE);
  const bob = as(app, BOB);
  const collection = '/api/webhook-automations';
  const draft = { name: 'Signups', eventType: 'user.created', message: 'New signup', push: true };
  const create = await alice('POST', collection, draft);
  assert.equal(create.status, 201);
  const { id, endpointPath } = create.body;
  const rule = `${collection}/${id}`;
  assert.equal((await alice('POST', collection, draft)).body.id, id);
  assert.equal((await alice('PATCH', rule, { enabled: true })).status, 409);
  assert.equal((await bob('PATCH', rule, { enabled: true })).status, 404);
  assert.deepEqual((await bob('GET', collection)).body, []);

  const secret = `whsec_${randomBytes(32).toString('base64')}`;
  assert.equal((await alice('PUT', `${rule}/secret`, { secret })).status, 403);
  await db.update(users).set({ clerkId: 'user_webhook_owner', avatarUrl: 'https://example.test/alice' }).where(eq(users.id, ALICE.id));
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'webhook-automation-test';
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    assert.equal(new URL(input instanceof Request ? input.url : input).pathname, '/v1/jwks');
    return Response.json({ keys: [{ ...key.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] });
  });
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT', kid })}.${encode({
    iss: 'https://example.clerk.accounts.dev', sub: 'user_webhook_owner', sid: 'sess_webhook',
    iat, nbf: iat - 1, exp: iat + 300, v: 2, sts: 'active',
  })}`;
  const token = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), key.privateKey).toString('base64url')}`;
  const storeSecret = async (value: string) => app.request(`${rule}/secret`, {
    method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: value }),
  });
  const configured = await storeSecret(secret);
  assert.equal(configured.status, 200);
  const status = await configured.json() as Record<string, unknown>;
  assert.equal(status.hasSecret, true);
  assert.equal('encryptedSecret' in status, false);
  assert.equal('encryptedSecret' in (await alice('GET', collection)).body[0], false);

  const send = (delivery: string, type = 'user.created', prefix = 'svix', age = 0, tamper = false) => {
    const body = JSON.stringify({ type, data: { email: 'private@example.test', recipient: BOB.id } });
    const timestamp = new Date(Date.now() - age);
    return app.request(endpointPath, { method: 'POST', headers: {
      'Content-Type': 'application/json', [`${prefix}-id`]: delivery,
      [`${prefix}-timestamp`]: String(Math.floor(timestamp.getTime() / 1000)),
      [`${prefix}-signature`]: new Webhook(secret).sign(delivery, timestamp, body),
    }, body: tamper ? body.replace('private', 'tampered') : body });
  };
  const outcome = async (response: Response) => (await response.json() as { outcome: string }).outcome;
  assert.equal((await send('tampered', draft.eventType, 'svix', 0, true)).status, 400);
  assert.equal((await send('old', draft.eventType, 'svix', 360_000)).status, 400);
  assert.equal(await outcome(await send('other', 'user.updated')), 'ignored');
  assert.equal(await outcome(await send('test')), 'verified');
  assert.deepEqual((await alice('GET', '/api/notifications?webhooks=1')).body, []);
  const enabled = await alice('PATCH', rule, { enabled: true });
  assert.equal(enabled.status, 200);
  assert.equal(enabled.body.push, true, 'a partial update preserves push settings');
  assert.equal(await outcome(await send('test')), 'duplicate');

  await db.insert(reminderDevices).values([ALICE, BOB].map(user => ({
    id: uuidv7(), userId: user.id, pushToken: `ExpoPushToken[${user.handle}]`, appId: 'com.lucidity.app',
  })));
  const outcomes = await Promise.all([send('live', draft.eventType, 'webhook'), send('live')].map(async request => outcome(await request)));
  assert.deepEqual(outcomes.sort(), ['delivered', 'duplicate']);
  assert.deepEqual((await bob('GET', '/api/notifications?webhooks=1')).body, []);
  assert.deepEqual((await alice('GET', '/api/notifications')).body, []);
  await alice('PATCH', '/api/notifications/read', {});
  const feed = (await alice('GET', '/api/notifications?webhooks=1')).body;
  assert.equal(feed.length, 1);
  assert.equal(feed[0].summary, draft.message);
  assert.equal(feed[0].readAt, null);
  assert.equal(feed[0].targetId, id);

  const pushes: Record<string, unknown>[] = [];
  const { runReminderSweep } = await import('../lib/reminderDelivery.js');
  await runReminderSweep({
    send: async message => { pushes.push(message); return { status: 'ok', id: 'test-ticket' }; },
    receipts: async () => ({}),
  });
  assert.deepEqual(pushes.map(push => push.to), ['ExpoPushToken[alice]']);
  assert.equal(JSON.stringify(pushes).includes('private@example.test'), false);
  assert.equal(JSON.stringify(pushes).includes(draft.message), false);

  assert.equal((await storeSecret(`whsec_${randomBytes(32).toString('base64')}`)).status, 200);
  assert.equal((await send('previous-secret')).status, 400);
  assert.equal((await alice('PATCH', rule, { enabled: true })).status, 409);
  assert.equal((await bob('DELETE', rule)).status, 204);
  assert.equal((await alice('GET', collection)).body.length, 1);
});
