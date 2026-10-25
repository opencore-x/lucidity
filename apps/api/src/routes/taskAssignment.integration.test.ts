import assert from 'node:assert/strict';
import { before, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from 'uuidv7';
import {
  projectMembers,
  messages,
  messageReceipts,
  notifications,
  messagingRestrictions,
  users,
  eq,
} from '@lucidity/db';
import { taskSyncRequest, type TaskSyncAction } from '@lucidity/shared';
import {
  hasDb,
  setTestEnv,
  resetDatabase,
  as,
  ALICE,
  BOB,
  CAROL,
} from '../test/harness.js';

describe(
  'task assignment messages',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let app: ReturnType<typeof import('../app.js').createApp>['app'];
    let db: (typeof import('../lib/db.js'))['db'];
    let alice: ReturnType<typeof as>,
      bob: ReturnType<typeof as>,
      carol: ReturnType<typeof as>;
    let projectId: string;

    before(async () => {
      setTestEnv();
      db = (await import('../lib/db.js')).db;
      app = (await import('../app.js')).createApp().app;
      alice = as(app, ALICE);
      bob = as(app, BOB);
      carol = as(app, CAROL);
    });
    beforeEach(async () => {
      await resetDatabase(db);
      delete process.env.LUCIDITY_MODERATOR_USER_IDS;
      const connection = await alice('POST', '/api/connections', {
        handle: BOB.handle,
      });
      assert.equal(
        (await bob('POST', `/api/connections/${connection.body.id}/accept`))
          .status,
        200,
      );
      projectId = (
        await alice('POST', '/api/projects', {
          name: 'Chat tasks',
          key: 'CHAT',
        })
      ).body.id;
      await db.insert(projectMembers).values(
        [BOB, CAROL].map((user) => ({
          id: uuidv7(),
          projectId,
          userId: user.id,
          access: 'edit' as const,
        })),
      );
    });
    const create = (assigneeId?: string) =>
      alice('POST', '/api/tasks', {
        title: 'Check the release',
        projectId,
        assigneeId,
      });

    test('assignee filters paginate accessible tasks without exposing private tasks', async () => {
      const first = (await create(BOB.id)).body;
      await create(BOB.id);
      await create(CAROL.id);
      const unassigned = (await create()).body;
      const privateTask = (await bob('POST', '/api/tasks', { title: 'Private Bob task', assigneeId: BOB.id })).body;
      for (const filter of [`assignee_id=${BOB.id}`, 'assignee_handle=BoB', 'assignee_handle=%40bob']) {
        const page = await alice('GET', `/api/tasks?${filter}&limit=1&sort_by=created_asc`);
        assert.equal(page.status, 200);
        assert.equal(page.body.total, 2);
        assert.equal(page.body.hasMore, true);
        assert.equal(page.body.tasks[0].id, first.id);
        const rest = (await alice('GET', `/api/tasks?${filter}&offset=1`)).body;
        assert.equal(rest.tasks.length, 1);
        assert.ok(!rest.tasks.some((task: { id: string }) => task.id === privateTask.id));
      }
      assert.deepEqual((await alice('GET', '/api/tasks?assignee_id=none')).body.tasks.map((task: { id: string }) => task.id), [unassigned.id]);
      assert.equal((await alice('GET', '/api/tasks?assignee_handle=missingperson')).body.total, 0);
      assert.equal((await alice('GET', '/api/tasks?assignee_id=bad')).status, 400);
      assert.equal((await alice('GET', '/api/tasks?assignee_handle=bad%20handle')).status, 400);
      assert.equal((await alice('GET', `/api/tasks?assignee_id=${BOB.id}&assignee_handle=bob`)).status, 400);
    });

    test('task detail retains identity and subtask progress, and child filtering respects access', async () => {
      const parent = (await create(BOB.id)).body;
      const child = (await alice('POST', '/api/tasks', { title: 'Child', projectId, parentTaskId: parent.id })).body;
      await alice('POST', '/api/tasks', { title: 'Other root', projectId });
      const result = await alice('GET', `/api/tasks?parent_task_id=${parent.id}`);
      assert.deepEqual(result.body.tasks.map((task: { id: string }) => task.id), [child.id]);
      const detail = (await bob('GET', `/api/tasks/${parent.id}`)).body;
      assert.equal(detail.assignee.handle, 'bob');
      assert.equal(detail.subtaskTotal, 1);
      assert.equal(detail.subtaskCompleted, 0);
      assert.equal((await alice('GET', '/api/tasks?parent_task_id=invalid')).status, 400);
      const privateTask = (await bob('POST', '/api/tasks', { title: 'Private parent' })).body;
      await bob('POST', '/api/tasks', { title: 'Private child', parentTaskId: privateTask.id });
      assert.equal((await alice('GET', `/api/tasks?parent_task_id=${privateTask.id}`)).body.total, 0);
    });

    test('assignee choices include the owner and members without exposing the roster to public readers', async () => {
      const task = (await create()).body;
      const choices = await bob('GET', `/api/tasks/${task.id}/assignees`);
      assert.equal(choices.status, 200);
      assert.deepEqual(choices.body.map((person: { id: string }) => person.id).sort(), [ALICE.id, BOB.id, CAROL.id].sort());
      assert.ok(choices.body.every((person: Record<string, unknown>) => !('email' in person) && !('clerkId' in person)));
      await db.delete(projectMembers).where(eq(projectMembers.userId, CAROL.id));
      await alice('PATCH', `/api/projects/${projectId}`, { visibility: 'public' });
      assert.equal((await carol('GET', `/api/tasks/${task.id}/assignees`)).status, 403);
      const inbox = (await alice('POST', '/api/tasks', { title: 'Inbox' })).body;
      assert.deepEqual((await alice('GET', `/api/tasks/${inbox.id}/assignees`)).body.map((person: { id: string }) => person.id), [ALICE.id]);
      assert.equal((await bob('GET', `/api/tasks/${inbox.id}/assignees`)).status, 404);
    });

    test('creation posts a linked notice in a new shared DM with one unread receipt', async () => {
      const task = await create(BOB.id);
      assert.equal(task.status, 201);
      const list = (await bob('GET', '/api/conversations')).body;
      assert.equal(list.length, 1);
      assert.equal(list[0].unreadCount, 1);
      assert.match(
        list[0].lastMessage.content,
        /Alice assigned CT-1: Check the release/,
      );
      const thread = list[0].id;
      const history = (
        await bob('GET', `/api/conversations/${thread}/messages`)
      ).body;
      assert.equal(history.length, 1);
      assert.equal(history[0].taskId, task.body.id);
      assert.equal(history[0].authorName, ALICE.name);
      assert.equal(
        (await bob('GET', `/api/tasks/${history[0].taskId}`)).status,
        200,
      );
      assert.equal(
        (await alice('GET', '/api/conversations')).body[0].unreadCount,
        0,
      );
      assert.equal((await carol('GET', '/api/conversations')).body.length, 0);
      assert.equal(
        (await carol('GET', `/api/conversations/${thread}/messages`)).status,
        404,
      );
      assert.equal((await db.select().from(messageReceipts)).length, 1);
      assert.equal(
        (await db.select().from(notifications)).filter(
          (n) => n.kind === 'assigned',
        ).length,
        1,
      );
      await bob('POST', `/api/conversations/${thread}/read`, {
        upTo: history[0].id,
      });
      assert.equal(
        (await bob('GET', '/api/conversations')).body[0].unreadCount,
        0,
      );
    });

    test('existing chat is reused and concurrent/repeated saves announce only a changed assignee', async () => {
      const thread = (
        await bob('POST', '/api/conversations', { handle: ALICE.handle })
      ).body.id;
      const task = await create();
      const assign = () =>
        alice('PATCH', `/api/tasks/${task.body.id}`, { assigneeId: BOB.id });
      const responses = await Promise.all([assign(), assign(), assign()]);
      assert.ok(responses.every((r) => r.status === 200));
      await alice('PATCH', `/api/tasks/${task.body.id}`, {
        assigneeId: BOB.id,
        title: 'Renamed',
      });
      await alice('PATCH', `/api/tasks/${task.body.id}`, { assigneeId: null });
      assert.equal((await db.select().from(messages)).length, 1);
      assert.equal((await bob('GET', '/api/conversations')).body[0].id, thread);
      await assign();
      const history = (
        await alice('GET', `/api/conversations/${thread}/messages`)
      ).body;
      assert.equal(history.length, 2);
      assert.match(history[1].content, /Renamed/);
    });

    test('reassignment goes to the assigning person and the new assignee only', async () => {
      const request = await bob('POST', '/api/connections', {
        handle: CAROL.handle,
      });
      await carol('POST', `/api/connections/${request.body.id}/accept`);
      const task = await create(BOB.id);
      assert.equal(
        (
          await bob('PATCH', `/api/tasks/${task.body.id}`, {
            assigneeId: CAROL.id,
          })
        ).status,
        200,
      );
      const carolChat = (await carol('GET', '/api/conversations')).body[0];
      assert.equal(carolChat.otherUser.id, BOB.id);
      assert.equal(carolChat.unreadCount, 1);
      assert.equal((await alice('GET', '/api/conversations')).body.length, 1);
      assert.equal(
        (await alice('GET', `/api/conversations/${carolChat.id}/messages`))
          .status,
        404,
      );
    });

    test('unassigned, self-assigned and rejected tasks create no chat messages', async () => {
      assert.equal((await create()).status, 201);
      assert.equal((await create(ALICE.id)).status, 201);
      assert.equal(
        (
          await alice('POST', '/api/tasks', {
            title: 'Private',
            assigneeId: BOB.id,
          })
        ).status,
        403,
      );
      assert.equal((await db.select().from(messages)).length, 0);
      assert.equal(
        (await db.select().from(notifications)).filter(
          (n) => n.kind === 'assigned',
        ).length,
        0,
      );
    });

    for (const blocker of [ALICE, BOB]) {
      test(`a block by ${blocker.name} prevents assignment messages in an existing chat`, async () => {
        const thread = (
          await alice('POST', '/api/conversations', { handle: BOB.handle })
        ).body.id;
        await as(app, blocker)(
          'PUT',
          `/api/messaging-safety/blocks/${blocker.id === ALICE.id ? BOB.id : ALICE.id}`,
        );
        assert.equal((await create(BOB.id)).status, 201);
        assert.equal(
          (await alice('GET', `/api/conversations/${thread}/messages`)).body
            .length,
          0,
        );
        assert.equal((await db.select().from(messageReceipts)).length, 0);
      });
    }

    test('project membership alone and messaging restrictions do not allow DM contact', async () => {
      assert.equal((await create(CAROL.id)).status, 201);
      await db
        .insert(messagingRestrictions)
        .values({
          userId: ALICE.id,
          reviewerId: CAROL.id,
          reason: 'Test restriction',
        });
      assert.equal((await create(BOB.id)).status, 201);
      assert.equal((await db.select().from(messages)).length, 0);
      assert.equal((await bob('GET', '/api/conversations')).body.length, 0);
    });

    test('offline upload retries produce one notice per accepted assignment', async () => {
      const taskId = uuidv7();
      const upload = (action: TaskSyncAction) => {
        const { path, ...request } = taskSyncRequest({
          version: 1,
          operationId: uuidv7(),
          action,
        });
        return () =>
          app.request(path, {
            ...request,
            headers: {
              ...request.headers,
              Authorization: `Bearer ${ALICE.key}`,
              'Content-Type': 'application/json',
            },
          });
      };
      const createUpload = upload({
        kind: 'create',
        data: {
          id: taskId,
          title: 'Offline task',
          projectId,
          assigneeId: BOB.id,
          status: 'pending',
          priority: 500,
        },
      });
      for (const response of await Promise.all([
        createUpload(),
        createUpload(),
      ]))
        assert.equal(response.status, 200);
      assert.equal((await db.select().from(messages)).length, 1);
      await alice('PATCH', `/api/tasks/${taskId}`, { assigneeId: null });
      const assignUpload = upload({
        kind: 'update',
        taskId,
        data: { assigneeId: BOB.id },
      });
      for (const response of await Promise.all([
        assignUpload(),
        assignUpload(),
      ]))
        assert.equal(response.status, 200);
      assert.equal((await db.select().from(messages)).length, 2);
    });

    test('delivery waits for the outer transaction and is discarded on rollback', async () => {
      const { withDatabaseTransaction, afterDatabaseCommit } =
        await import('../lib/db.js');
      const { notifyTaskAssignment } = await import('../lib/taskAssignment.js');
      const { tasks } = await import('@lucidity/db');
      const created = await create();
      const [task] = await db
        .select()
        .from(tasks)
        .where(eq(tasks.id, created.body.id));
      const [actor] = await db
        .select()
        .from(users)
        .where(eq(users.id, ALICE.id));
      let delivered = 0;
      await assert.rejects(
        withDatabaseTransaction(async () => {
          await withDatabaseTransaction(async () => {
            await notifyTaskAssignment({ ...task, assigneeId: BOB.id }, actor);
            afterDatabaseCommit(() => {
              delivered++;
            });
          });
          assert.equal(delivered, 0);
          throw new Error('roll back');
        }),
        /roll back/,
      );
      assert.equal(delivered, 0);
      assert.equal((await db.select().from(messages)).length, 0);
      assert.equal((await db.select().from(messageReceipts)).length, 0);
      assert.equal((await bob('GET', '/api/conversations')).body.length, 0);
      await withDatabaseTransaction(async () => {
        await withDatabaseTransaction(async () => {
          afterDatabaseCommit(() => {
            delivered++;
          });
        });
        assert.equal(delivered, 0);
      });
      assert.equal(delivered, 1);
    });

    test('ordinary messages cannot forge task links, and moderation removes an assignment link', async () => {
      const task = await create(BOB.id);
      const [notice] = await db.select().from(messages);
      const path = `/api/conversations/${notice.conversationId}/messages`;
      const ordinary = await alice('POST', path, {
        content: 'Hello',
        taskId: task.body.id,
      });
      assert.equal(ordinary.status, 201);
      assert.equal(ordinary.body.taskId, null);
      assert.equal(
        (await alice('POST', path, { id: notice.id, content: notice.content }))
          .status,
        409,
      );
      const reportId = uuidv7();
      await bob('POST', '/api/messaging-safety/reports', {
        id: reportId,
        messageId: notice.id,
        reason: 'spam',
      });
      process.env.LUCIDITY_MODERATOR_USER_IDS = CAROL.id;
      assert.equal(
        (
          await carol(
            'POST',
            `/api/messaging-safety/moderation/reports/${reportId}`,
            { action: 'remove', note: 'Test removal' },
          )
        ).status,
        200,
      );
      const removed = (await bob('GET', path)).body.find(
        (m: { id: string }) => m.id === notice.id,
      );
      assert.equal(removed.taskId, null);
      assert.equal(removed.content, 'Message removed after review.');
    });
  },
);
