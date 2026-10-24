import assert from 'node:assert/strict';
import { before, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from 'uuidv7';
import {
  lucidFollowups,
  comments,
  messages,
  projectMembers,
  eq,
} from '@lucidity/db';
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
  'private contextual follow-ups',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let db: (typeof import('../lib/db.js'))['db'];
    let alice: ReturnType<typeof as>,
      bob: ReturnType<typeof as>,
      carol: ReturnType<typeof as>;
    let taskId: string, conversationId: string;
    before(async () => {
      setTestEnv();
      db = (await import('../lib/db.js')).db;
      const app = (await import('../app.js')).createApp().app;
      alice = as(app, ALICE);
      bob = as(app, BOB);
      carol = as(app, CAROL);
    });
    beforeEach(async () => {
      await resetDatabase(db);
      const connection = await alice('POST', '/api/connections', {
        handle: BOB.handle,
      });
      await bob('POST', `/api/connections/${connection.body.id}/accept`);
      conversationId = (
        await alice('POST', '/api/conversations', { handle: BOB.handle })
      ).body.id;
      const projectId = (
        await alice('POST', '/api/projects', {
          name: 'Shared work',
          key: 'SHR',
        })
      ).body.id;
      await db
        .insert(projectMembers)
        .values({ id: uuidv7(), projectId, userId: BOB.id, access: 'edit' });
      taskId = (
        await alice('POST', '/api/tasks', { title: 'Design', projectId })
      ).body.id;
    });
    const comment = (content = '@lucid remind me of this', extra = {}) =>
      alice('POST', `/api/tasks/${taskId}/comments`, {
        id: uuidv7(),
        content,
        invokeLucid: true,
        invocationTimeZone: 'Asia/Kolkata',
        ...extra,
      });
    const endpoint = (id: string) => `/api/lucid/followups/${id}`;
    const save = (row: { revision: number; source: unknown }, extra = {}) => ({
      commandId: uuidv7(),
      revision: row.revision,
      source: row.source,
      kind: 'reminder',
      text: 'Check this privately',
      condition: { kind: 'none' },
      localDate: '2099-10-15',
      localTime: '14:30',
      timeZone: 'Asia/Kolkata',
      ...extra,
    });

    test('a retried invocation creates one private job with an exact source and no shared reply', async () => {
      const source = await bob('POST', `/api/tasks/${taskId}/comments`, {
        content: 'Please review this specification',
      });
      const id = uuidv7();
      const runs = await Promise.all([
        comment('@lucid remind me of this in 2 hours', { id }),
        comment('@lucid remind me of this in 2 hours', { id }),
      ]);
      assert.deepEqual(runs.map((r) => r.status).sort(), [200, 201]);
      const invocation = runs[0]!.body.lucidInvocation;
      assert.equal(invocation.status, 'completed');
      assert.equal(invocation.hasFollowup, true);
      assert.equal((await db.select().from(lucidFollowups)).length, 1);
      assert.equal((await db.select().from(comments)).length, 2);
      const result = (await alice('GET', endpoint(invocation.id))).body;
      assert.equal(result.followup.state, 'scheduled');
      assert.deepEqual(result.followup.source, {
        kind: 'comment',
        taskId,
        commentId: source.body.id,
      });
      assert.ok(
        Math.abs(
          new Date(result.followup.scheduledAt).getTime() -
            Date.now() -
            7200_000,
        ) < 20_000,
      );
      assert.equal(result.followup.timeZone, 'Asia/Kolkata');
      for (const other of [bob, carol]) {
        assert.equal((await other('GET', endpoint(invocation.id))).status, 404);
        assert.deepEqual((await other('GET', '/api/lucid/followups')).body, []);
      }
      assert.deepEqual(
        (await alice('GET', '/api/lucid/invocations?pending=1')).body,
        [],
      );
      assert.equal(invocation.text, undefined);
      assert.equal(invocation.scheduledAt, undefined);
    });
    test('missing details, timezone, conditional prose and drafts never silently schedule', async () => {
      for (const [content, extra] of [
        ['@lucid remind me of this tomorrow', {}],
        ['@lucid remind me in 2 hours', { invocationTimeZone: undefined }],
        ['@lucid if Bob has not replied by tomorrow afternoon, remind me', {}],
        ['@lucid send a follow-up in 2 hours', {}],
      ] as const) {
        const run = (await comment(content, extra)).body.lucidInvocation;
        const result = (await alice('GET', endpoint(run.id))).body.followup;
        assert.equal(result.state, 'needs_details');
        if (content.includes('if Bob')) assert.equal(result.condition, null);
        if (content.includes('send')) {
          assert.equal(result.kind, 'draft');
          assert.equal(result.text, null);
        }
      }
      assert.equal((await db.select().from(comments)).length, 4);
    });
    test('save, reschedule, cancel and resolve have revision checks and retry identity', async () => {
      const run = (await comment('@lucid remind me tomorrow')).body
        .lucidInvocation;
      const original = (await alice('GET', endpoint(run.id))).body.followup;
      const input = save(original);
      const saved = await alice('PUT', endpoint(run.id), input);
      assert.equal(saved.status, 200);
      assert.equal(saved.body.followup.revision, 1);
      assert.equal(saved.body.followup.scheduledAt, '2099-10-15T09:00:00.000Z');
      assert.equal(
        (await alice('PUT', endpoint(run.id), input)).body.followup.revision,
        1,
      );
      assert.equal(
        (await alice('PUT', endpoint(run.id), { ...input, text: 'Changed' }))
          .status,
        409,
      );
      assert.equal(
        (await alice('PUT', endpoint(run.id), save(original))).status,
        409,
      );
      const rescheduled = (
        await alice(
          'PUT',
          endpoint(run.id),
          save(saved.body.followup, { localTime: '15:30' }),
        )
      ).body.followup;
      assert.equal(rescheduled.revision, 2);
      const cancel = { commandId: uuidv7(), revision: 2, action: 'cancel' };
      assert.equal(
        (await alice('POST', endpoint(run.id), cancel)).body.followup.state,
        'cancelled',
      );
      assert.equal(
        (await alice('POST', endpoint(run.id), cancel)).body.followup.revision,
        3,
      );
      assert.equal(
        (
          await alice('POST', endpoint(run.id), {
            commandId: uuidv7(),
            revision: 3,
            action: 'resolve',
          })
        ).body.followup.state,
        'resolved',
      );
    });
    test('source and condition choices cannot reach other tasks, future context or unknown people', async () => {
      const run = (await comment('@lucid remind me tomorrow')).body
        .lucidInvocation;
      const row = (await alice('GET', endpoint(run.id))).body.followup;
      const later = await comment('Later', { invokeLucid: false });
      assert.equal(
        (
          await alice(
            'PUT',
            endpoint(run.id),
            save(row, {
              source: { kind: 'comment', taskId, commentId: later.body.id },
            }),
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await alice(
            'PUT',
            endpoint(run.id),
            save(row, {
              source: {
                kind: 'comment',
                taskId: uuidv7(),
                commentId: row.source.commentId,
              },
            }),
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await alice(
            'PUT',
            endpoint(run.id),
            save(row, { condition: { kind: 'reply', userId: CAROL.id } }),
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await alice(
            'PUT',
            endpoint(run.id),
            save(row, {
              condition: { kind: 'task_completed', taskId: uuidv7() },
            }),
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await alice(
            'PUT',
            endpoint(run.id),
            save(row, {
              localDate: '2099-03-08',
              localTime: '02:30',
              timeZone: 'America/New_York',
            }),
          )
        ).status,
        400,
      );
    });
    test('deleted or changed source content is redacted and can still be cancelled', async () => {
      const parent = await comment('Private source text', {
        invokeLucid: false,
      });
      const run = (await comment('@lucid remind me of this in 2 hours')).body
        .lucidInvocation;
      await alice('DELETE', `/api/tasks/${taskId}/comments/${parent.body.id}`);
      const read = (await alice('GET', endpoint(run.id))).body;
      assert.equal(read.followup.state, 'unavailable');
      assert.equal(read.followup.source, null);
      assert.equal(read.followup.text, null);
      assert.deepEqual(read.references, []);
      assert.ok(!JSON.stringify(read).includes('Private source text'));
      assert.equal(
        (
          await alice('POST', endpoint(run.id), {
            commandId: uuidv7(),
            revision: 0,
            action: 'cancel',
          })
        ).status,
        200,
      );
      assert.equal(
        (await db.select().from(lucidFollowups))[0]!.state,
        'cancelled',
      );
    });
    test('a quoted message is the exact reminder source even after later discussion', async () => {
      const path = `/api/conversations/${conversationId}/messages`;
      const parent = await bob('POST', path, { content: 'Confirm this' });
      await bob('POST', path, { content: 'Unrelated later message' });
      const result = await alice('POST', path, {
        content: '@lucid remind me of this in 2 hours',
        invokeLucid: true,
        invocationTimeZone: 'Asia/Kolkata',
        replyToId: parent.body.id,
      });
      const read = (
        await alice('GET', endpoint(result.body.lucidInvocation.id))
      ).body;
      assert.equal(read.followup.source.messageId, parent.body.id);
      assert.equal((await db.select().from(messages)).length, 3);
    });
  },
);
