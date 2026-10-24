import assert from 'node:assert/strict';
import { before, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from 'uuidv7';
import {
  lucidFollowups,
  reminderDeliveries,
  messages,
  comments,
  projectMembers,
  eq,
  sql,
} from '@lucidity/db';
import {
  hasDb,
  setTestEnv,
  resetDatabase,
  as,
  ALICE,
  BOB,
} from '../test/harness.js';
import type { ReminderTransport } from '../lib/reminderDelivery.js';

describe(
  'conditional follow-up delivery',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let db: (typeof import('../lib/db.js'))['db'];
    let sweep: (typeof import('../lib/reminderDelivery.js'))['runReminderSweep'];
    let queue: (typeof import('../lib/followupDelivery.js'))['queueDueFollowups'];
    let next: (typeof import('../lib/reminderDelivery.js'))['nextReminderAt'];
    let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>;
    let conversationId: string, taskId: string, deviceId: string;
    let sent: Record<string, unknown>[];
    const transport: ReminderTransport = {
      send: async (payload) => {
        sent.push(payload);
        return { status: 'ok', id: `ticket-${sent.length}` };
      },
      receipts: async () => ({}),
    };
    before(async () => {
      setTestEnv();
      process.env.REMINDER_PUSH_ENABLED = 'true';
      db = (await import('../lib/db.js')).db;
      ({ runReminderSweep: sweep, nextReminderAt: next } =
        await import('../lib/reminderDelivery.js'));
      ({ queueDueFollowups: queue } =
        await import('../lib/followupDelivery.js'));
      const app = (await import('../app.js')).createApp().app;
      alice = as(app, ALICE);
      bob = as(app, BOB);
    });
    beforeEach(async () => {
      await resetDatabase(db);
      sent = [];
      const connection = await alice('POST', '/api/connections', {
        handle: BOB.handle,
      });
      await bob('POST', `/api/connections/${connection.body.id}/accept`);
      conversationId = (
        await alice('POST', '/api/conversations', { handle: BOB.handle })
      ).body.id;
      const projectId = (
        await alice('POST', '/api/projects', { name: 'Shared', key: 'SHR' })
      ).body.id;
      await db
        .insert(projectMembers)
        .values({ id: uuidv7(), projectId, userId: BOB.id, access: 'edit' });
      taskId = (
        await alice('POST', '/api/tasks', { title: 'Shared', projectId })
      ).body.id;
      deviceId = uuidv7();
      assert.equal(
        (
          await alice('PUT', `/api/reminder-devices/${deviceId}`, {
            pushToken: 'ExpoPushToken[synthetic]',
            appId: 'com.lucidity.app.dev',
          })
        ).status,
        200,
      );
    });
    async function prepare(
      kind: 'comment' | 'message' = 'message',
      condition = 'reply',
    ) {
      const path =
        kind === 'comment'
          ? `/api/tasks/${taskId}/comments`
          : `/api/conversations/${conversationId}/messages`;
      await bob('POST', path, { content: 'Earlier context' });
      const source = await alice('POST', path, {
        content: 'Please confirm the specification',
      });
      const created = await alice('POST', path, {
        content: '@lucid remind me of this tomorrow',
        invokeLucid: true,
        invocationTimeZone: 'Asia/Kolkata',
      });
      const id = created.body.lucidInvocation.id;
      const original = (await alice('GET', `/api/lucid/followups/${id}`)).body
        .followup;
      const input = {
        commandId: uuidv7(),
        revision: 0,
        source: original.source,
        kind: 'reminder',
        text: 'PRIVATE FOLLOW-UP TEXT',
        condition:
          condition === 'reply'
            ? { kind: 'reply', userId: BOB.id }
            : condition === 'task_completed'
              ? { kind: 'task_completed', taskId }
              : { kind: 'none' },
        localDate: '2099-10-15',
        localTime: '14:30',
        timeZone: 'Asia/Kolkata',
      };
      assert.equal(
        (await alice('PUT', `/api/lucid/followups/${id}`, input)).status,
        200,
      );
      return { id, source: source.body.id, path, input };
    }
    const due = (id: string) =>
      db.execute(
        sql`UPDATE lucid_followups SET scheduled_at = now() - interval '1 second' WHERE id = ${id}::uuid`,
      );

    test('closed-app delivery is durable, deduplicated and contains no private text', async () => {
      const run = await prepare();
      assert.equal(await next(), new Date('2099-10-15T09:00:00Z').getTime());
      await due(run.id);
      await Promise.all([queue(), queue()]);
      const jobs = await db.select().from(reminderDeliveries);
      assert.equal(jobs.length, 1);
      // Recover an abandoned lease as a worker would after a restart.
      await db
        .update(reminderDeliveries)
        .set({ state: 'leased', leaseUntil: new Date(Date.now() - 1_000) })
        .where(eq(reminderDeliveries.id, jobs[0]!.id));
      await Promise.all([sweep(transport), sweep(transport)]);
      await sweep(transport);
      assert.equal(sent.length, 1);
      assert.deepEqual(sent[0]!.data, {
        followupId: run.id,
        accountId: ALICE.id,
        deliveryId: jobs[0]!.id,
      });
      assert.ok(!JSON.stringify(sent).includes('PRIVATE'));
      assert.equal(
        (await db.select().from(lucidFollowups))[0]!.state,
        'delivered',
      );
    });
    test('only the named person replying to the exact source suppresses a reminder', async () => {
      for (const kind of ['message', 'comment'] as const) {
        const run = await prepare(kind);
        await bob('POST', run.path, { content: 'An unrelated new subject' });
        await alice('POST', run.path, {
          content: 'My own reply is not Bob',
          replyToId: run.source,
        });
        await due(run.id);
        await queue();
        const reply = await bob('POST', run.path, {
          content: 'Confirmed',
          replyToId: run.source,
        });
        assert.equal(reply.status, 201);
        await sweep(transport);
        const [row] = await db
          .select()
          .from(lucidFollowups)
          .where(eq(lucidFollowups.id, run.id));
        assert.equal(row!.state, 'resolved');
        assert.equal(row!.resolvedBy, reply.body.id);
      }
      assert.equal(sent.length, 0);
    });
    test('unrelated and agent messages do not resolve a pending question', async () => {
      const run = await prepare();
      await bob('POST', run.path, { content: 'Unrelated news' });
      await db
        .insert(messages)
        .values({
          id: uuidv7(),
          conversationId,
          senderUserId: BOB.id,
          senderKind: 'agent',
          content: 'Agent reply',
          replyToId: run.source,
        });
      await due(run.id);
      await sweep(transport);
      assert.equal(sent.length, 1);
    });
    test('task completion and manual resolution suppress pending jobs', async () => {
      const taskRun = await prepare('comment', 'task_completed');
      const manual = await prepare('message', 'none');
      await due(taskRun.id);
      await due(manual.id);
      await queue();
      assert.equal(
        (await alice('PATCH', `/api/tasks/${taskId}`, { status: 'completed' }))
          .status,
        200,
      );
      await alice('POST', `/api/lucid/followups/${manual.id}`, {
        commandId: uuidv7(),
        revision: 1,
        action: 'resolve',
      });
      await sweep(transport);
      assert.equal(sent.length, 0);
      assert.ok(
        (await db.select().from(lucidFollowups)).every(
          (row) => row.state === 'resolved',
        ),
      );
    });
    test('cancel and reschedule invalidate queued revisions without duplicate jobs', async () => {
      const cancelled = await prepare(),
        moved = await prepare();
      await due(cancelled.id);
      await due(moved.id);
      await queue();
      await alice('POST', `/api/lucid/followups/${cancelled.id}`, {
        commandId: uuidv7(),
        revision: 1,
        action: 'cancel',
      });
      const input = {
        ...moved.input,
        commandId: uuidv7(),
        revision: 1,
        localTime: '15:30',
      };
      assert.equal(
        (await alice('PUT', `/api/lucid/followups/${moved.id}`, input)).status,
        200,
      );
      await sweep(transport);
      assert.equal(sent.length, 0);
      await due(moved.id);
      await sweep(transport);
      await sweep(transport);
      assert.equal(sent.length, 1);
      assert.equal((await db.select().from(reminderDeliveries)).length, 3);
    });
    test('block, lost source, account switch and expiry suppress stale delivery', async () => {
      const missing = await prepare('comment');
      await due(missing.id);
      await queue();
      await db.delete(comments).where(eq(comments.id, missing.source));
      await sweep(transport);
      assert.equal(sent.length, 0);
      assert.equal(
        (
          await db
            .select()
            .from(lucidFollowups)
            .where(eq(lucidFollowups.id, missing.id))
        )[0]!.state,
        'unavailable',
      );
      const switched = await prepare();
      await due(switched.id);
      await queue();
      await bob('PUT', `/api/reminder-devices/${uuidv7()}`, {
        pushToken: 'ExpoPushToken[synthetic]',
        appId: 'com.lucidity.app.dev',
        revision: 1,
      });
      await sweep(transport);
      assert.equal(sent.length, 0);
      const expired = await prepare();
      await db.execute(
        sql`UPDATE lucid_followups SET scheduled_at = now() - interval '2 hours' WHERE id = ${expired.id}::uuid`,
      );
      await sweep(transport);
      assert.equal(
        (
          await db
            .select()
            .from(lucidFollowups)
            .where(eq(lucidFollowups.id, expired.id))
        )[0]!.state,
        'expired',
      );
      await alice('PUT', `/api/reminder-devices/${deviceId}`, {
        pushToken: 'ExpoPushToken[synthetic]',
        appId: 'com.lucidity.app.dev',
        revision: 2,
      });
      const blocked = await prepare();
      await due(blocked.id);
      await queue();
      await bob('PUT', `/api/messaging-safety/blocks/${ALICE.id}`);
      await sweep(transport);
      assert.equal(sent.length, 0);
    });
    test('a transport failure retries the same job and rechecks resolution', async () => {
      const run = await prepare();
      await due(run.id);
      await sweep({
        ...transport,
        send: async () => {
          throw new Error('synthetic offline');
        },
      });
      const jobs = await db.select().from(reminderDeliveries);
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0]!.state, 'pending');
      assert.equal(jobs[0]!.attempts, 1);
      await bob('POST', run.path, {
        content: 'Now confirmed',
        replyToId: run.source,
      });
      await db.update(reminderDeliveries).set({ nextAttemptAt: new Date() });
      await sweep(transport);
      assert.equal(sent.length, 0);
      assert.equal(
        (await db.select().from(lucidFollowups))[0]!.state,
        'resolved',
      );
    });
  },
);
