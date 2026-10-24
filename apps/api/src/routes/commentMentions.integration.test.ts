import assert from 'node:assert/strict';
import { before, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from 'uuidv7';
import { comments, projectMembers, notifications, messages, messageReceipts, reminderDevices, reminderDeliveries, eq } from '@lucidity/db';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

describe('comment mentions', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let db: (typeof import('../lib/db.js'))['db'];
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, carol: ReturnType<typeof as>;
  let taskId: string, projectId: string;
  before(async () => {
    setTestEnv();
    db = (await import('../lib/db.js')).db;
    const app = (await import('../app.js')).createApp().app;
    alice = as(app, ALICE); bob = as(app, BOB); carol = as(app, CAROL);
  });
  beforeEach(async () => {
    await resetDatabase(db);
    const connection = await alice('POST', '/api/connections', { handle: BOB.handle });
    await bob('POST', `/api/connections/${connection.body.id}/accept`);
    projectId = (await alice('POST', '/api/projects', { name: 'Mentions', key: 'MEN' })).body.id;
    await db.insert(projectMembers).values({ id: uuidv7(), projectId, userId: BOB.id, access: 'edit' });
    taskId = (await alice('POST', '/api/tasks', { title: 'Check measurements', projectId })).body.id;
  });
  const post = (content: string, id = uuidv7()) => alice('POST', `/api/tasks/${taskId}/comments`, { content, id });

  test('a resolved mention writes one linked Activity row and one shared chat notice', async () => {
    const response = await post('Please @BoB check this. @bob');
    assert.equal(response.status, 201);
    assert.deepEqual(response.body.mentions, [{ userId: BOB.id, handle: 'bob' }]);
    const feed = (await bob('GET', '/api/notifications')).body;
    assert.equal(feed.length, 1); assert.equal(feed[0].kind, 'mentioned');
    assert.equal(feed[0].commentId, response.body.id); assert.equal(feed[0].targetId, taskId);
    const list = (await bob('GET', '/api/conversations')).body;
    assert.equal(list.length, 1); assert.equal(list[0].unreadCount, 1);
    const history = (await bob('GET', `/api/conversations/${list[0].id}/messages`)).body;
    assert.equal(history[0].commentId, response.body.id); assert.equal(history[0].taskId, taskId);
    assert.equal((await db.select().from(messageReceipts)).length, 1);
    assert.equal((await alice('GET', '/api/notifications')).body.length, 0);
  });
  test('concurrent retries and remove/re-add edits do not send the same mention again', async () => {
    const id = uuidv7();
    const results = await Promise.all([post('@bob please check', id), post('@bob please check', id)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
    await alice('PATCH', `/api/tasks/${taskId}/comments/${id}`, { content: 'Thanks' });
    assert.deepEqual((await bob('GET', `/api/tasks/${taskId}/comments/${id}`)).body.mentions, []);
    await alice('PATCH', `/api/tasks/${taskId}/comments/${id}`, { content: '@bob thanks' });
    assert.equal((await db.select().from(messages)).length, 1);
    assert.equal((await db.select().from(notifications)).length, 1);
    assert.equal((await post('Different content', id)).status, 409);
  });
  test('mention wins over the ordinary assignee comment notification, including later edits', async () => {
    await alice('PATCH', `/api/tasks/${taskId}`, { assigneeId: BOB.id });
    await db.delete(notifications); await db.delete(messages);
    const comment = await post('Check this');
    assert.equal((await bob('GET', '/api/notifications')).body[0].kind, 'commented');
    await alice('PATCH', `/api/tasks/${taskId}/comments/${comment.body.id}`, { content: '@bob check this' });
    const feed = (await bob('GET', '/api/notifications')).body;
    assert.equal(feed.length, 1); assert.equal(feed[0].kind, 'mentioned');
    await post('@bob another question');
    assert.equal((await bob('GET', '/api/notifications')).body.length, 2);
  });
  test('outsiders, self mentions, email and code create no mention notifications', async () => {
    const result = await post('@carol @alice bob@example.com `@bob`');
    assert.equal(result.status, 201);
    assert.deepEqual(result.body.mentions, [{ userId: ALICE.id, handle: 'alice' }]);
    assert.equal((await db.select().from(notifications)).length, 0);
    assert.equal((await carol('GET', `/api/tasks/${taskId}/comment-mentions`)).status, 403);
    const candidates = (await alice('GET', `/api/tasks/${taskId}/comment-mentions?q=bo`)).body;
    assert.deepEqual(candidates.map((p: { userId: string }) => p.userId), [BOB.id]);
  });
  test('membership permits Activity mentions but does not open a DM without a connection', async () => {
    await db.insert(projectMembers).values({ id: uuidv7(), projectId, userId: CAROL.id, access: 'view' });
    await post('@carol please read');
    assert.equal((await carol('GET', '/api/notifications')).body[0].kind, 'mentioned');
    assert.equal((await db.select().from(messages)).length, 0);
  });
  test('a block prevents mentions and removes the person from suggestions', async () => {
    assert.equal((await bob('PUT', `/api/messaging-safety/blocks/${ALICE.id}`)).status, 200);
    const response = await post('@bob please check');
    assert.equal(response.status, 201);
    assert.deepEqual(response.body.mentions, []);
    assert.equal((await db.select().from(messages)).length, 0);
  });
  test('an old comment is retrievable by anchor, and read state is recipient-scoped', async () => {
    const comment = await post('@bob check this');
    await post('@bob another question');
    assert.equal((await bob('GET', `/api/tasks/${taskId}/comments?limit=1`)).body.length, 1);
    assert.equal((await bob('GET', `/api/tasks/${taskId}/comments/${comment.body.id}`)).body.id, comment.body.id);
    await alice('PATCH', '/api/notifications/read', { commentId: comment.body.id });
    assert.equal((await bob('GET', '/api/notifications/unread')).body.unread, 2);
    await bob('PATCH', '/api/notifications/read', { commentId: comment.body.id });
    assert.equal((await bob('GET', '/api/notifications/unread')).body.unread, 1);
    await bob('PATCH', '/api/notifications/read', { ids: [] });
    assert.equal((await bob('GET', '/api/notifications/unread')).body.unread, 1);
    await bob('PATCH', '/api/notifications/read', { commentId: comment.body.id, read: false });
    assert.equal((await bob('GET', '/api/notifications/unread')).body.unread, 2);
    assert.equal((await bob('PATCH', '/api/notifications/read', { ids: ['invalid'] })).status, 400);
    await alice('DELETE', `/api/tasks/${taskId}/comments/${comment.body.id}`);
    assert.equal((await bob('GET', `/api/tasks/${taskId}/comments/${comment.body.id}`)).status, 404);
    assert.ok((await db.select().from(messages)).some((m) => m.commentId === comment.body.id));
  });
  test('a chat write failure rolls back the comment and notification together', async () => {
    await db.execute(`CREATE FUNCTION reject_mention() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'receipt failure'; END $$`);
    await db.execute(`CREATE TRIGGER reject_mention BEFORE INSERT ON message_receipts FOR EACH ROW EXECUTE FUNCTION reject_mention()`);
    try {
      assert.equal((await post('@bob check')).status, 500);
      assert.equal((await db.select().from(comments)).length, 0);
      assert.equal((await db.select().from(notifications)).length, 0);
      assert.equal((await db.select().from(messages)).length, 0);
    } finally {
      await db.execute('DROP TRIGGER reject_mention ON message_receipts');
      await db.execute('DROP FUNCTION reject_mention()');
    }
  });

  const registerDevice = async () => {
    const id = uuidv7();
    await db.insert(reminderDevices).values({ id, userId: BOB.id, pushToken: 'ExpoPushToken[mention-test]', appId: 'com.lucidity.app' });
    return id;
  };
  const sweep = async () => {
    const sent: Record<string, unknown>[] = [];
    const transport = { send: async (message: Record<string, unknown>) => {
      sent.push(message); return { status: 'ok' as const, id: `ticket-${sent.length}` };
    }, receipts: async () => ({}) };
    const { runReminderSweep } = await import('../lib/reminderDelivery.js');
    await Promise.all([runReminderSweep(transport), runReminderSweep(transport)]);
    return sent;
  };
  test('one mention queues one push per device, with the exact anchor and no comment contents', async () => {
    await registerDevice();
    const id = uuidv7();
    await post('@bob check the confidential measurements', id);
    await post('@bob check the confidential measurements', id);
    assert.equal((await db.select().from(reminderDeliveries)).length, 1);
    assert.equal((await db.select().from(messages)).length, 1);
    const sent = await sweep();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].channelId, 'task-mentions');
    assert.equal((sent[0].data as { commentId: string }).commentId, id);
    assert.equal((sent[0].data as { taskId: string }).taskId, taskId);
    assert.ok(!JSON.stringify(sent).includes('confidential'));
    assert.equal((await sweep()).length, 0);
  });
  test('reading the comment before delivery cancels the pending push', async () => {
    await registerDevice();
    const comment = await post('@bob check');
    await bob('PATCH', '/api/notifications/read', { commentId: comment.body.id });
    assert.equal((await sweep()).length, 0);
    assert.equal((await db.select().from(reminderDeliveries))[0].state, 'cancelled');
  });
  test('removed mentions and deleted comments cancel their pending push', async () => {
    await registerDevice();
    const first = await post('@bob check');
    const second = await post('@bob another question');
    await alice('PATCH', `/api/tasks/${taskId}/comments/${first.body.id}`, { content: 'Never mind' });
    await alice('DELETE', `/api/tasks/${taskId}/comments/${second.body.id}`);
    assert.equal((await sweep()).length, 0);
  });
  test('losing task access cancels a queued mention alert', async () => {
    await registerDevice();
    await post('@bob check');
    await db.delete(projectMembers).where(eq(projectMembers.userId, BOB.id));
    assert.equal((await sweep()).length, 0);
  });
  test('a device account switch cannot deliver another person’s mention', async () => {
    const deviceId = await registerDevice();
    await post('@bob check');
    await db.update(reminderDevices).set({ userId: ALICE.id }).where(eq(reminderDevices.id, deviceId));
    assert.equal((await sweep()).length, 0);
  });
  test('a block after queuing cancels the mention push', async () => {
    await registerDevice();
    await post('@bob check');
    await bob('PUT', `/api/messaging-safety/blocks/${ALICE.id}`);
    assert.equal((await sweep()).length, 0);
  });
});
