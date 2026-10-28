import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';
import { resetRateLimits } from '../lib/rateLimit.js';

describe('direct messaging safety through real routes', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let db: (typeof import('../lib/db.js'))['db'];
  let alice: ReturnType<typeof as>;
  let bob: ReturnType<typeof as>;
  let carol: ReturnType<typeof as>;
  let thread: string;
  const path = '/api/messaging-safety';
  const send = (content = 'hello') => bob('POST', `/api/conversations/${thread}/messages`, { id: uuidv7(), content });
  before(async () => {
    setTestEnv();
    db = (await import('../lib/db.js')).db;
    const { app } = (await import('../app.js')).createApp();
    alice = as(app, ALICE); bob = as(app, BOB); carol = as(app, CAROL);
  });
  beforeEach(async () => {
    await resetDatabase(db); resetRateLimits(); delete process.env.LUCIDITY_MODERATOR_USER_IDS;
    const request = await alice('POST', '/api/connections', { handle: 'bob' });
    assert.equal((await bob('POST', `/api/connections/${request.body.id}/accept`)).status, 200);
    thread = (await alice('POST', '/api/conversations', { handle: 'bob' })).body.id;
  });
  test('blocks both directions, existing DMs, reconnection, typing and read receipts', async () => {
    const message = await send(); assert.equal(message.status, 201);
    assert.equal((await alice('PUT', `${path}/blocks/${BOB.id}`)).status, 200);
    assert.equal((await alice('PUT', `${path}/blocks/${BOB.id}`)).status, 200);
    assert.equal((await send()).status, 403);
    assert.equal((await alice('POST', `/api/conversations/${thread}/messages`, { content: 'hello' })).status, 403);
    for (const who of [alice, bob]) {
      assert.equal((await who('POST', `/api/conversations/${thread}/typing`)).status, 403);
      assert.equal((await who('POST', `/api/conversations/${thread}/read`)).body.read, 0);
      assert.deepEqual((await who('GET', `/api/conversations/${thread}/receipts`)).body, []);
    }
    assert.equal((await bob('POST', '/api/connections', { handle: 'alice' })).status, 403);
    assert.equal((await bob('POST', '/api/conversations', { handle: 'alice' })).status, 403);
    assert.equal((await alice('GET', `${path}/blocks`)).body.length, 1);
    assert.equal((await bob('GET', `${path}/blocks`)).body.length, 0);
    assert.equal((await alice('GET', `/api/conversations/${thread}/messages`)).body[0].content, 'hello');
    assert.equal((await alice('DELETE', `${path}/blocks/${BOB.id}`)).status, 204);
    assert.equal((await send()).status, 403, 'unblocking must not silently reconnect');
    const req = await alice('POST', '/api/connections', { handle: 'bob' });
    await bob('POST', `/api/connections/${req.body.id}/accept`);
    assert.equal((await send()).status, 201);
  });
  test('blocks cannot be removed by the blocked person or reveal the blocker', async () => {
    await alice('PUT', `${path}/blocks/${BOB.id}`);
    await bob('DELETE', `${path}/blocks/${ALICE.id}`);
    assert.equal((await send()).status, 403);
    assert.deepEqual((await bob('GET', `${path}/users/${ALICE.id}`)).body, { blockedByMe: false, canMessage: false });
    assert.equal((await alice('PUT', `${path}/blocks/${ALICE.id}`)).status, 400);
    assert.equal((await alice('PUT', `${path}/blocks/not-a-uuid`)).status, 400);
  });
  test('blocking removes a pending request and prevents its acceptance', async () => {
    const req = await carol('POST', '/api/connections', { handle: 'alice' });
    await alice('PUT', `${path}/blocks/${CAROL.id}`);
    assert.equal((await alice('POST', `/api/connections/${req.body.id}/accept`)).status, 404);
    assert.equal((await carol('POST', '/api/connections', { handle: 'alice' })).status, 403);
  });
  test('concurrent block and send serialize; a completed block prevents all later sends', async () => {
    const [blocked, sent] = await Promise.all([alice('PUT', `${path}/blocks/${BOB.id}`), send('racing')]);
    assert.equal(blocked.status, 200); assert.ok([201,403].includes(sent.status));
    assert.equal((await send('after block')).status, 403);
    const rows = (await alice('GET', `/api/conversations/${thread}/messages`)).body;
    assert.equal(rows.length, sent.status === 201 ? 1 : 0);
  });
  test('filters before storing or delivering; normal messages remain usable', async () => {
    assert.equal((await send('I will kill you')).status, 422);
    assert.equal((await alice('GET', `/api/conversations/${thread}/messages`)).body.length, 0);
    assert.equal((await send('Please kill the background process')).status, 201);
  });
  test('reports require access, capture only the reported message, and retry without duplication', async () => {
    const message = await send('reported text');
    const payload = { id: uuidv7(), messageId: message.body.id, reason: 'harassment', details: 'Context' };
    assert.equal((await carol('POST', `${path}/reports`, payload)).status, 404);
    assert.equal((await bob('POST', `${path}/reports`, payload)).status, 404);
    await alice('PUT', `${path}/blocks/${BOB.id}`);
    assert.equal((await alice('POST', `${path}/reports`, payload)).status, 201);
    assert.equal((await alice('POST', `${path}/reports`, payload)).status, 200);
    assert.equal((await alice('POST', `${path}/reports`, { ...payload, id: uuidv7() })).body.id, payload.id);
    assert.equal((await bob('GET', `${path}/moderation/reports`)).status, 403);
    process.env.LUCIDITY_MODERATOR_USER_IDS = CAROL.id;
    const queue = await carol('GET', `${path}/moderation/reports`);
    assert.equal(queue.body.length, 1); assert.equal(queue.body[0].evidence, 'reported text');
    assert.equal(queue.body[0].details, 'Context');
    assert.equal((await alice('GET', `${path}/moderation/reports`)).status, 403);
  });
  test('only an allowlisted moderator removes content and restricts further contact', async () => {
    const message = await send('reported text'); const id = uuidv7();
    await alice('POST', `${path}/reports`, { id, messageId: message.body.id, reason: 'spam' });
    const review = { action: 'restrict', note: 'Reviewed repeated harassment.' };
    assert.equal((await bob('POST', `${path}/moderation/reports/${id}`, review)).status, 403);
    process.env.LUCIDITY_MODERATOR_USER_IDS = CAROL.id;
    assert.equal((await carol('POST', `${path}/moderation/reports/${id}`, review)).status, 200);
    assert.equal((await alice('GET', `/api/conversations/${thread}/messages`)).body[0].content, 'Message removed after review.');
    assert.equal((await send()).status, 403);
    assert.equal((await bob('POST', '/api/connections', { handle: 'carol' })).status, 403);
    assert.equal((await carol('POST', `${path}/moderation/reports/${id}`, review)).status, 409);
    assert.equal((await carol('GET', `${path}/moderation/reports?status=restricted`)).body[0].evidence, 'reported text');
    await carol('DELETE', `${path}/moderation/restrictions/${BOB.id}`);
    assert.equal((await send()).status, 201);
  });
  test('evidence expires after 90 days and account deletion removes identity links and blocks', async () => {
    const { messageReports, messagingRestrictions, userBlocks, users, eq, sql } = await import('@lucidity/db');
    const { purgeExpiredMessageReports } = await import('../lib/messageReportRetention.js');
    const first = await send('old evidence'); const second = await send('recent evidence');
    const oldId = uuidv7(); const newId = uuidv7();
    for (const [id, messageId] of [[oldId, first.body.id], [newId, second.body.id]]) {
      assert.equal((await alice('POST', `${path}/reports`, { id, messageId, reason: 'spam' })).status, 201);
    }
    await db.update(messageReports).set({ createdAt: new Date(Date.now() - 91 * 86400000) }).where(eq(messageReports.id, oldId));
    await purgeExpiredMessageReports();
    assert.deepEqual((await db.select().from(messageReports)).map(r => r.id), [newId]);
    await alice('PUT', `${path}/blocks/${BOB.id}`);
    process.env.LUCIDITY_MODERATOR_USER_IDS = CAROL.id;
    await carol('POST', `${path}/moderation/reports/${newId}`, { action: 'restrict', note: 'Synthetic review' });
    await db.update(users).set({ clerkId: 'clerk_bob' }).where(eq(users.id, BOB.id));
    await db.execute(sql`SELECT delete_lucidity_account(${BOB.id}::uuid, ${BOB.email}::text)`);
    const [retained] = await db.select().from(messageReports);
    assert.equal(retained?.id, newId);
    assert.equal(retained?.reportedUserId, null);
    assert.equal(retained?.messageId, null);
    assert.equal(retained?.evidence, 'recent evidence');
    await db.update(users).set({ clerkId: 'clerk_alice' }).where(eq(users.id, ALICE.id));
    await db.execute(sql`SELECT delete_lucidity_account(${ALICE.id}::uuid, ${ALICE.email}::text)`);
    assert.equal((await db.select().from(messageReports))[0]?.reporterId, null);
    assert.equal((await carol('GET', `${path}/moderation/reports?status=restricted`)).body[0].evidence, 'recent evidence');
    await db.update(messageReports).set({ createdAt: new Date(Date.now() - 91 * 86400000) });
    await purgeExpiredMessageReports();
    assert.equal((await db.select().from(messageReports)).length, 0);
    assert.equal((await db.select().from(userBlocks)).length, 0);
    assert.equal((await db.select().from(messagingRestrictions)).length, 0);
  });
});
