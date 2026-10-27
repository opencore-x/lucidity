import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { users, organizations, projects, projectMembers, tasks, comments, notifications, messageReports, taskEvents, conversations, conversationParticipants, messages, requests, eq } from '@lucidity/db';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';
import { resetRateLimits } from '../lib/rateLimit.js';

describe('shared content reports', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let db: (typeof import('../lib/db.js'))['db'];
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, carol: ReturnType<typeof as>;
  let projectId: string, taskId: string, commentId: string, orgId: string, notificationId: string;
  const path = '/api/messaging-safety';
  const payload = (contentType: string, contentId: string) => ({ id: uuidv7(), contentType, contentId, reason: 'harassment', details: 'Please review' });
  before(async () => {
    setTestEnv(); db = (await import('../lib/db.js')).db;
    const { app } = (await import('../app.js')).createApp();
    alice = as(app, ALICE); bob = as(app, BOB); carol = as(app, CAROL);
  });
  beforeEach(async () => {
    await resetDatabase(db); resetRateLimits(); process.env.LUCIDITY_MODERATOR_USER_IDS = CAROL.id;
    projectId = uuidv7(); taskId = uuidv7(); commentId = uuidv7(); orgId = uuidv7(); notificationId = uuidv7();
    await db.insert(organizations).values({ id: orgId, name: 'Public org', handle: 'sample-org', createdBy: BOB.id, inviteToken: 'NEVER-RETAIN-THIS' });
    await db.insert(projects).values({ id: projectId, userId: BOB.id, name: 'Shared project', visibility: 'shared' });
    await db.insert(projectMembers).values({ id: uuidv7(), projectId, userId: ALICE.id, access: 'view' });
    await db.insert(tasks).values({ id: taskId, userId: BOB.id, projectId, title: 'Reported task', description: 'Task text' });
    await db.insert(comments).values({ id: commentId, userId: BOB.id, taskId, content: 'Reported comment' });
    await db.insert(notifications).values({ id: notificationId, userId: ALICE.id, actorId: BOB.id, kind: 'commented', summary: 'Reported activity', targetType: 'task', targetId: taskId });
  });
  test('snapshots only visible public fields, never private profile or invitation credentials', async () => {
    await db.update(users).set({ bio: 'Reported bio', avatarUrl: 'https://example.test/avatar.png' }).where(eq(users.id, BOB.id));
    for (const [type, id] of [['profile', BOB.id], ['organization', orgId]]) {
      const input = payload(type!, id!);
      assert.equal((await alice('POST', `${path}/content-reports`, { ...input, evidence: 'forged' })).status, 201);
      assert.equal((await alice('POST', `${path}/content-reports`, input)).status, 200);
    }
    const reports = (await carol('GET', `${path}/moderation/reports`)).body;
    assert.equal(reports.length, 2);
    const evidence = reports.map((r: { evidence: string }) => r.evidence).join('');
    assert.match(evidence, /Reported bio/); assert.match(evidence, /Public org/);
    assert.doesNotMatch(evidence, /NEVER-RETAIN-THIS|email|clerk|forged/);
    const profile = reports.find((r: { contentType: string }) => r.contentType === 'profile');
    assert.equal(profile.contentId, null, 'only the nullable user FK links a profile report to its account');
    assert.equal((await bob('GET', `${path}/moderation/reports`)).status, 403);
    assert.equal((await alice('POST', `${path}/content-reports`, payload('profile', ALICE.id))).status, 404);
  });
  test('view members can report; outsiders and revoked members cannot snapshot private work', async () => {
    for (const [type, id] of [['project', projectId], ['task', taskId], ['comment', commentId]]) {
      assert.equal((await alice('GET', `${path}/content/${type}/${id}`)).status, 200);
      assert.equal((await carol('GET', `${path}/content/${type}/${id}`)).status, 404);
      assert.equal((await carol('POST', `${path}/content-reports`, payload(type!, id!))).status, 404);
    }
    await db.delete(projectMembers).where(eq(projectMembers.projectId, projectId));
    assert.equal((await alice('POST', `${path}/content-reports`, payload('comment', commentId))).status, 404);
    await db.update(projects).set({ visibility: 'public' }).where(eq(projects.id, projectId));
    assert.equal((await alice('POST', `${path}/content-reports`, payload('task', taskId))).status, 201);
    await db.update(tasks).set({ deletedAt: new Date() }).where(eq(tasks.id, taskId));
    assert.equal((await alice('POST', `${path}/content-reports`, payload('comment', commentId))).status, 404);
  });
  test('activity reports belong to the recipient and IDs cannot be reused for other targets', async () => {
    const input = payload('notification', notificationId);
    assert.equal((await bob('POST', `${path}/content-reports`, input)).status, 404);
    assert.equal((await alice('POST', `${path}/content-reports`, input)).status, 201);
    assert.equal((await alice('POST', `${path}/content-reports`, { ...input, contentType: 'comment', contentId: commentId })).status, 409);
    const review = await carol('POST', `${path}/moderation/reports/${input.id}`, { action: 'remove', note: 'Reviewed activity' });
    assert.equal(review.status, 200);
    assert.equal((await db.select().from(notifications))[0]?.summary, 'Activity removed after review.');
  });
  test('moderators redact each surface without deleting shared work or guessing the author', async () => {
    for (const [type, id] of [['profile', BOB.id], ['organization', orgId], ['project', projectId], ['task', taskId], ['comment', commentId]]) {
      const input = payload(type!, id!);
      assert.equal((await alice('POST', `${path}/content-reports`, input)).status, 201);
      assert.equal((await bob('POST', `${path}/moderation/reports/${input.id}`, { action: 'remove', note: 'Unauthorized' })).status, 403);
      if (['organization', 'project', 'task'].includes(type!)) {
        assert.equal((await carol('POST', `${path}/moderation/reports/${input.id}`, { action: 'restrict', note: 'Cannot infer editor' })).status, 409);
      }
      assert.equal((await carol('POST', `${path}/moderation/reports/${input.id}`, { action: 'remove', note: 'Reviewed evidence' })).status, 200);
    }
    assert.equal((await db.select().from(tasks)).length, 1);
    assert.equal((await db.select().from(projectMembers)).length, 1);
    assert.equal((await db.select().from(comments))[0]?.content, 'Comment removed after review.');
    assert.equal((await db.select().from(users).where(eq(users.id, BOB.id)))[0]?.handle, null);
    assert.equal((await db.select().from(messageReports)).find(r => r.contentType === 'comment')?.evidence, 'Reported comment');
  });
  test('history and standups follow their original audience and can be redacted', async () => {
    const eventId = uuidv7(), threadId = uuidv7(), messageId = uuidv7();
    await db.insert(taskEvents).values({ id: eventId, taskId, actorId: BOB.id, actorKind: 'human', type: 'updated', changes: [{ field: 'title', before: 'Previous title', after: 'Reported task' }] });
    await db.insert(conversations).values({ id: threadId, kind: 'standup', title: 'Reported standup', organizationId: orgId });
    await db.insert(conversationParticipants).values([ALICE.id, BOB.id].map(userId => ({ id: uuidv7(), conversationId: threadId, userId })));
    await db.insert(messages).values({ id: messageId, conversationId: threadId, senderUserId: BOB.id, content: 'Reported update' });
    for (const [type, id] of [['task_event', eventId], ['standup', threadId]]) {
      assert.equal((await carol('POST', `${path}/content-reports`, payload(type!, id!))).status, 404);
      const input = payload(type!, id!);
      assert.equal((await alice('POST', `${path}/content-reports`, input)).status, 201);
      assert.equal((await carol('POST', `${path}/moderation/reports/${input.id}`, { action: 'remove', note: 'Reviewed' })).status, 200);
    }
    const input = { id: uuidv7(), messageId, reason: 'spam' };
    assert.equal((await carol('POST', `${path}/reports`, input)).status, 404);
    assert.equal((await alice('POST', `${path}/reports`, input)).status, 201);
    assert.equal((await carol('POST', `${path}/moderation/reports/${input.id}`, { action: 'remove', note: 'Reviewed update' })).status, 200);
    assert.deepEqual((await db.select().from(taskEvents).where(eq(taskEvents.id, eventId)))[0]?.changes, []);
    assert.equal((await db.select().from(messages).where(eq(messages.id, messageId)))[0]?.content, 'Message removed after review.');
  });
  test('request notes are snapshotted only after checking private request access', async () => {
    await db.insert(requests).values({ id: uuidv7(), taskId, organizationId: orgId, notes: 'Private purchasing note', isPrivate: true });
    assert.equal((await alice('GET', `${path}/content/task/${taskId}`)).status, 404);
    await db.update(tasks).set({ assigneeId: ALICE.id }).where(eq(tasks.id, taskId));
    const input = payload('task', taskId);
    assert.equal((await alice('POST', `${path}/content-reports`, input)).status, 201);
    const [report] = await db.select().from(messageReports).where(eq(messageReports.id, input.id));
    assert.match(report!.evidence, /Private purchasing note/);
    assert.equal((await carol('POST', `${path}/moderation/reports/${input.id}`, { action: 'remove', note: 'Reviewed notes' })).status, 200);
    assert.equal((await db.select().from(requests))[0]?.notes, null);
  });
  test('concurrent retries retain one report and the durable daily limit includes content reports', async () => {
    const input = payload('comment', commentId);
    const results = await Promise.all([alice('POST', `${path}/content-reports`, input), alice('POST', `${path}/content-reports`, { ...input, id: uuidv7() })]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 201]);
    assert.equal((await db.select().from(messageReports)).length, 1);
    await db.insert(messageReports).values(Array.from({ length: 19 }, () => ({ id: uuidv7(), reporterId: ALICE.id, reason: 'spam', evidence: 'Synthetic earlier report' })));
    assert.equal((await alice('POST', `${path}/content-reports`, payload('task', taskId))).status, 429);
  });
});
