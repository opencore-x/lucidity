import assert from 'node:assert/strict';
import { before, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from 'uuidv7';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { WebSocket } from 'ws';
import { lucidInvocations, comments, messages, messageReceipts, projectMembers, users, tasks, eq } from '@lucidity/db';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

describe('explicit Lucid invocations', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let db: (typeof import('../lib/db.js'))['db'];
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, carol: ReturnType<typeof as>;
  let taskId: string, projectId: string, conversationId: string;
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
    conversationId = (await alice('POST', '/api/conversations', { handle: BOB.handle })).body.id;
    projectId = (await alice('POST', '/api/projects', { name: 'Shared work', key: 'SHR' })).body.id;
    await db.insert(projectMembers).values({ id: uuidv7(), projectId, userId: BOB.id, access: 'edit' });
    taskId = (await alice('POST', '/api/tasks', { title: 'Check the design', description: 'Shared context', projectId })).body.id;
  });
  const comment = (extra = {}) => alice('POST', `/api/tasks/${taskId}/comments`, { id: uuidv7(), content: '@lucid summarize this', invokeLucid: true, ...extra });
  const message = (extra = {}) => alice('POST', `/api/conversations/${conversationId}/messages`, { id: uuidv7(), content: '@lucid summarize this', invokeLucid: true, ...extra });
  const action = (id: string, action: string, claimToken: string, extra = {}) => alice('POST', `/api/lucid/invocations/${id}`, { action, claimToken, ...extra });

  test('explicit reply links stay in their source and are part of retry identity', async () => {
    const parentComment = await comment({ content: 'Please confirm', invokeLucid: false });
    const parentMessage = await message({ content: 'Please confirm', invokeLucid: false });
    for (const [path, parent, foreign] of [
      [`/api/tasks/${taskId}/comments`, parentComment.body.id, parentMessage.body.id],
      [`/api/conversations/${conversationId}/messages`, parentMessage.body.id, parentComment.body.id],
    ]) {
      const body = { id: uuidv7(), content: 'Confirmed', replyToId: parent };
      const reply = await bob('POST', path!, body);
      assert.equal(reply.status, 201);
      assert.equal(reply.body.replyToId, parent);
      assert.equal((await bob('POST', path!, body)).status, 200);
      assert.equal((await bob('POST', path!, { ...body, replyToId: null })).status, 409);
      assert.equal((await bob('POST', path!, { ...body, id: uuidv7(), replyToId: foreign })).status, 404);
      const listed = await alice('GET', path!);
      assert.equal(listed.body.find((row: { id: string }) => row.id === body.id).replyToId, parent);
    }
  });
  test('Lucid identity is distinct, and a legacy collision preserves the person', async () => {
    const candidates = (await alice('GET', `/api/tasks/${taskId}/comment-mentions?q=lu`)).body;
    assert.deepEqual(candidates, [{ kind: 'lucid', name: 'Lucid', handle: 'lucid' }]);
    await db.update(users).set({ handle: 'lucid' }).where(eq(users.id, BOB.id));
    assert.equal((await alice('GET', '/api/lucid/identity')).body.available, false);
    const person = await comment();
    assert.equal(person.status, 201);
    assert.equal(person.body.mentions[0].userId, BOB.id);
    assert.equal((await db.select().from(lucidInvocations)).length, 0);
  });
  test('only explicit new human prose starts work; edits, backfill and agent replies do not', async () => {
    for (const content of ['> @lucid quote', '`@lucid`', '```\n@lucid', '"@lucid help"', '@bob hello']) {
      assert.equal((await comment({ content })).status, 201);
    }
    const historical = await comment({ invokeLucid: false });
    await comment({ id: historical.body.id });
    await alice('PATCH', `/api/tasks/${taskId}/comments/${historical.body.id}`, { content: '@lucid now' });
    await comment({ source: 'claude' });
    await message({ senderKind: 'agent' });
    assert.equal((await db.select().from(lucidInvocations)).length, 0);
  });
  test('repeated comment delivery creates one invocation with an attributable source', async () => {
    const id = uuidv7();
    const replies = await Promise.all([comment({ id }), comment({ id })]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 201]);
    const run = replies[0]!.body.lucidInvocation;
    assert.equal(run.id, replies[1]!.body.lucidInvocation.id);
    assert.deepEqual(run.source, { kind: 'comment', taskId, commentId: id });
    assert.equal(run.invokerId, ALICE.id);
    assert.equal(run.status, 'queued');
    assert.equal(run.claimToken, undefined);
    assert.equal((await db.select().from(lucidInvocations)).length, 1);
  });
  test('claim is exclusive and completion retries retain one private comment answer', async () => {
    const run = (await comment()).body.lucidInvocation;
    const token = uuidv7();
    assert.equal((await action(run.id, 'claim', token)).status, 200);
    assert.equal((await action(run.id, 'claim', uuidv7())).status, 409);
    const done = await action(run.id, 'complete', token, { content: 'Here is the summary. @lucid' });
    assert.equal(done.body.invocation.status, 'completed');
    assert.equal((await action(run.id, 'complete', token, { content: 'Here is the summary. @lucid' })).status, 200);
    const replies = await db.select().from(comments);
    assert.equal(replies.length, 1);
    assert.equal((await alice('GET', `/api/lucid/invocations/${run.id}`)).body.response, 'Here is the summary. @lucid');
    assert.equal((await db.select().from(lucidInvocations)).length, 1);
    assert.equal((await bob('GET', `/api/tasks/${taskId}/comments/${run.source.commentId}`)).body.lucidInvocation, undefined);
  });
  test('DM completion creates no shared answer, receipt or invocation metadata', async () => {
    const id = uuidv7();
    const sent = await message({ id });
    const run = sent.body.lucidInvocation;
    assert.equal(sent.body.senderKind, 'human');
    assert.equal((await message({ id })).body.lucidInvocation.id, run.id);
    const token = uuidv7();
    await action(run.id, 'claim', token);
    await action(run.id, 'complete', token, { content: 'A shared answer.' });
    await action(run.id, 'complete', token, { content: 'A shared answer.' });
    const thread = (await bob('GET', `/api/conversations/${conversationId}/messages`)).body;
    assert.equal(thread.length, 1);
    assert.equal(thread[0].lucidInvocation, undefined);
    assert.equal((await db.select().from(messageReceipts)).length, 1);
    assert.equal((await alice('GET', `/api/lucid/invocations/${run.id}`)).body.response, 'A shared answer.');
  });
  test('context is limited to this source and is not readable or controllable by others', async () => {
    await alice('POST', '/api/tasks', { title: 'PRIVATE SECRET TASK' });
    await alice('POST', `/api/tasks/${taskId}/comments`, { content: 'Earlier shared detail' });
    const run = (await comment()).body.lucidInvocation;
    const token = uuidv7();
    assert.equal((await bob('POST', `/api/lucid/invocations/${run.id}`, { action: 'claim', claimToken: token })).status, 404);
    assert.deepEqual((await carol('GET', `/api/lucid/invocations?taskId=${taskId}`)).body, []);
    assert.deepEqual((await bob('GET', '/api/lucid/invocations?pending=1')).body, []);
    const claimed = await action(run.id, 'claim', token);
    assert.equal(claimed.body.context.invoker.id, ALICE.id);
    assert.equal(claimed.body.context.discussion[0].content, 'Earlier shared detail');
    assert.ok(!JSON.stringify(claimed.body).includes('PRIVATE SECRET'));
  });

  test('task edits can finish their request while source edits still invalidate it', async () => {
    const run = (await comment({ content: '@lucid rename this task' })).body.lucidInvocation;
    const token = uuidv7();
    const claimed = await action(run.id, 'claim', token);
    assert.equal(claimed.body.context.task.id, taskId);
    assert.equal(claimed.body.context.task.status, 'pending');
    assert.equal(claimed.body.context.task.projectId, projectId);
    assert.equal((await alice('PATCH', `/api/tasks/${taskId}`, { title: 'Updated through tools' })).status, 200);
    assert.equal((await action(run.id, 'heartbeat', token)).body.invocation.status, 'running');
    assert.equal((await action(run.id, 'complete', token, { content: 'Renamed the task.' })).body.invocation.status, 'completed');
    const changed = (await comment()).body.lucidInvocation;
    const next = uuidv7();
    await action(changed.id, 'claim', next);
    await alice('PATCH', `/api/tasks/${taskId}/comments/${changed.source.commentId}`, { content: 'Actually, stop.' });
    assert.equal((await action(changed.id, 'complete', next, { content: 'Stale reply' })).body.invocation.status, 'invalidated');
  });

  test('DM context includes dated sender identities, reply references and bounded history coverage', async () => {
    const first = await bob('POST', `/api/conversations/${conversationId}/messages`, { id: uuidv7(), content: 'Earlier reply' });
    const reply = await alice('POST', `/api/conversations/${conversationId}/messages`, { id: uuidv7(), content: 'Thanks', replyToId: first.body.id });
    const run = (await message()).body.lucidInvocation;
    const claim = await action(run.id, 'claim', uuidv7());
    assert.equal(claim.body.context.source.kind, 'message');
    assert.equal(claim.body.context.requestedAt, run.createdAt);
    assert.equal(claim.body.context.discussionHasMore, false);
    assert.deepEqual(claim.body.context.discussion[0], {
      id: first.body.id, author: BOB.name, authorId: BOB.id, authorHandle: BOB.handle,
      kind: 'human', content: 'Earlier reply', createdAt: first.body.createdAt, replyToId: null,
    });
    assert.equal(claim.body.context.discussion[1].replyToId, first.body.id);
    assert.equal(claim.body.context.discussion[1].id, reply.body.id);
    await db.insert(messages).values(Array.from({ length: 31 }, () => ({ id: uuidv7(), conversationId,
      senderUserId: ALICE.id, senderKind: 'human' as const, content: 'More discussion' })));
    const next = (await message()).body.lucidInvocation;
    const nextClaim = await action(next.id, 'claim', uuidv7());
    assert.equal(nextClaim.body.context.discussionHasMore, true);
    assert.equal(nextClaim.body.context.discussion.length, 30);
    assert.ok(!nextClaim.body.context.discussion.some((entry: { id: string }) => entry.id === first.body.id));
  });
  test('DM context supplies participant identities for assignee lookups', async () => {
    const run = (await message()).body.lucidInvocation;
    const claimed = await action(run.id, 'claim', uuidv7());
    assert.deepEqual(claimed.body.context.participants, [ALICE, BOB].map(({ id, name, handle }) => ({ id, name, handle })));
  });
  test('an exact message link survives pagination without disclosing another conversation', async () => {
    const source = (await message()).body;
    await db.insert(messages).values(Array.from({ length: 55 }, () => ({ id: uuidv7(), conversationId,
      senderUserId: ALICE.id, senderKind: 'human' as const, content: 'Later discussion' })));
    assert.ok(!(await bob('GET', `/api/conversations/${conversationId}/messages`)).body.some((m: { id: string }) => m.id === source.id));
    const anchor = (await bob('GET', `/api/conversations/${conversationId}/messages?at=${source.id}`)).body;
    assert.equal(anchor.length, 1); assert.equal(anchor[0].lucidInvocation, undefined);
    assert.deepEqual((await bob('GET', `/api/conversations/${conversationId}/messages?at=${uuidv7()}`)).body, []);
    assert.equal((await carol('GET', `/api/conversations/${conversationId}/messages?at=${source.id}`)).status, 404);
    assert.equal((await bob('GET', `/api/conversations/${conversationId}/messages?at=invalid`)).status, 400);
    const token = uuidv7();
    await action(source.lucidInvocation.id, 'claim', token);
    const completed = await action(source.lucidInvocation.id, 'complete', token, { content: 'Latest answer' });
    const latest = (await bob('GET', `/api/conversations/${conversationId}/messages`)).body.at(-1);
    assert.equal(latest.content, 'Later discussion');
    assert.equal(completed.body.invocation.hasPrivateReply, true);
  });
  test('migration preserves previously published replies without treating unrelated agent comments as shared answers', async () => {
    const commentRun = (await comment()).body.lucidInvocation;
    const messageRun = (await message()).body.lucidInvocation;
    await db.insert(comments).values({ id: commentRun.replyId, taskId, userId: ALICE.id, content: 'Previously public comment', authorKind: 'agent' });
    await db.insert(messages).values({ id: messageRun.replyId, conversationId, senderUserId: ALICE.id, content: 'Previously public message', senderKind: 'agent' });
    const unrelated = await comment({ content: 'Unrelated agent comment', source: 'claude', invokeLucid: false });
    const sql = readFileSync(new URL('../../../../packages/db/drizzle/0078_private_lucid_replies.sql', import.meta.url), 'utf8');
    for (const statement of sql.split('--> statement-breakpoint').slice(2)) await db.execute(statement);
    for (const run of [commentRun, messageRun]) {
      const saved = (await alice('GET', `/api/lucid/invocations/${run.id}`)).body;
      assert.equal(saved.invocation.sharedReplyId, run.replyId);
      assert.match(saved.response, /^Previously public/);
    }
    assert.equal((await alice('GET', `/api/tasks/${taskId}/comments/${unrelated.body.id}`)).body.lucidInvocation, undefined);
    assert.equal((await db.select().from(comments)).length, 3);
  });
  test('only the requester can read or share a reply, with one edited public copy on retries', async () => {
    for (const kind of ['comment', 'message']) {
      const sent = await (kind === 'comment' ? comment() : message());
      const run = sent.body.lucidInvocation, token = uuidv7();
      const endpoint = `/api/lucid/invocations/${run.id}`;
      await action(run.id, 'claim', token);
      await action(run.id, 'complete', token, { content: 'PRIVATE notes and a useful summary' });
      for (const other of [bob, carol]) {
        assert.equal((await other('GET', endpoint)).status, 404);
        assert.equal((await other('POST', endpoint, { action: 'share', content: 'Leaked' })).status, 404);
        assert.deepEqual((await other('GET', `/api/lucid/invocations?${kind === 'comment' ? `taskId=${taskId}` : `conversationId=${conversationId}`}`)).body, []);
      }
      const copies = await Promise.all(Array.from({ length: 2 }, () => alice('POST', endpoint, { action: 'share', content: 'A useful summary' })));
      assert.ok(copies.every((r) => r.status === 200));
      const sharedId = copies[0]!.body.invocation.sharedReplyId;
      assert.equal(sharedId, copies[1]!.body.invocation.sharedReplyId);
      assert.equal((await alice('GET', endpoint)).body.response, 'PRIVATE notes and a useful summary');
      const path = kind === 'comment' ? `/api/tasks/${taskId}/comments` : `/api/conversations/${conversationId}/messages`;
      const visible = (await bob('GET', path)).body;
      const shared = visible.find((r: { id: string }) => r.id === sharedId);
      assert.equal(shared.content, 'A useful summary');
      assert.equal(shared.replyToId, sent.body.id);
      assert.equal(shared.lucidInvocation, undefined);
      assert.ok(!JSON.stringify(visible).includes('PRIVATE'));
    }
  });
  test('private answers never reach the peer socket, inbox preview, unread count or notifications', async () => {
    const { createRoomHandler } = await import('../room/index.js');
    const room = new Hono();
    const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app: room });
    room.get('/room', createRoomHandler(upgradeWebSocket, async () => ({ id: BOB.id }), {
      get: async () => null, observe: async () => { throw new Error('No daemon in this test'); },
    }));
    const server = serve({ fetch: room.fetch, hostname: '127.0.0.1', port: 0 });
    injectWebSocket(server);
    if (!server.listening) await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/room?role=phone`);
    const frames: any[] = [];
    socket.on('message', (raw) => frames.push(JSON.parse(raw.toString())));
    try {
      await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
      const sent = await message(), run = sent.body.lucidInvocation, token = uuidv7();
      await action(run.id, 'claim', token);
      await action(run.id, 'complete', token, { content: 'PRIVATE response' });
      const beforeShare = (await bob('GET', '/api/conversations')).body;
      assert.ok(!JSON.stringify(beforeShare).includes('PRIVATE'));
      assert.equal(beforeShare.find((r: { id: string }) => r.id === conversationId).unreadCount, 1);
      assert.ok(!JSON.stringify((await bob('GET', '/api/notifications')).body).includes('PRIVATE'));
      await alice('POST', `/api/lucid/invocations/${run.id}`, { action: 'share', content: 'Public excerpt' });
      // A later shared frame is a barrier: all earlier writes use this same socket.
      const deadline = Date.now() + 3000;
      while (!frames.some((f) => f.message?.content === 'Public excerpt') && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 10));
      const delivered = frames.filter((f) => f.type === 'message');
      assert.equal(delivered.length, 2);
      assert.ok(delivered.every((f) => f.message.lucidInvocation === undefined));
      assert.ok(!JSON.stringify(frames).includes('PRIVATE'));
      assert.equal(delivered[1].message.content, 'Public excerpt');
    } finally {
      socket.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
  test('sharing rechecks source, blocks and current write access', async () => {
    const sent = await bob('POST', `/api/tasks/${taskId}/comments`, { content: '@lucid help', invokeLucid: true });
    const id = sent.body.lucidInvocation.id, token = uuidv7();
    await bob('POST', `/api/lucid/invocations/${id}`, { action: 'claim', claimToken: token });
    await bob('POST', `/api/lucid/invocations/${id}`, { action: 'complete', claimToken: token, content: 'Private answer' });
    await db.delete(projectMembers).where(eq(projectMembers.userId, BOB.id));
    assert.equal((await bob('GET', `/api/lucid/invocations/${id}`)).status, 403);
    assert.equal((await bob('POST', `/api/lucid/invocations/${id}`, { action: 'share', content: 'Too late' })).status, 403);
    const run = (await message()).body.lucidInvocation;
    await action(run.id, 'claim', token);
    await action(run.id, 'complete', token, { content: 'Private DM answer' });
    await bob('PUT', `/api/messaging-safety/blocks/${ALICE.id}`);
    assert.equal((await alice('POST', `/api/lucid/invocations/${run.id}`, { action: 'share', content: 'Blocked' })).status, 403);
    assert.equal((await db.select().from(messages)).length, 1);
  });
  test('stop before claim or during execution prevents publication and retry', async () => {
    for (const started of [false, true]) {
      const run = (await comment()).body.lucidInvocation;
      const token = uuidv7();
      if (started) await action(run.id, 'claim', token);
      await action(run.id, 'stop', token);
      assert.equal((await action(run.id, 'claim', token)).body.context, undefined);
      assert.equal((await action(run.id, 'complete', token, { content: 'Too late' })).body.invocation.status, 'stopped');
      assert.equal((await db.select().from(comments).where(eq(comments.id, run.replyId))).length, 0);
    }
  });
  test('old claims on another computer cannot hide newly queued work', async () => {
    for (let index = 0; index < 20; index++) {
      const run = (await comment()).body.lucidInvocation;
      await action(run.id, 'claim', uuidv7());
    }
    const queued = (await comment()).body.lucidInvocation;
    const pending = (await alice('GET', '/api/lucid/invocations?pending=1')).body;
    assert.equal(pending[0].id, queued.id); assert.equal(pending[0].status, 'queued');
  });
  test('editing or deleting the source prevents stale output', async () => {
    for (const remove of [false, true]) {
      const sent = await comment();
      const run = sent.body.lucidInvocation, token = uuidv7();
      await action(run.id, 'claim', token);
      await alice(remove ? 'DELETE' : 'PATCH', `/api/tasks/${taskId}/comments/${sent.body.id}`, remove ? undefined : { content: 'Changed request' });
      const result = await action(run.id, 'complete', token, { content: 'Outdated answer' });
      assert.equal(result.body.invocation.status, 'invalidated');
      assert.equal((await db.select().from(comments).where(eq(comments.id, run.replyId))).length, 0);
    }
  });
  test('deleting a completed source preserves private answers and prevents replay', async () => {
    for (const kind of ['comment', 'message']) {
      const sent = await (kind === 'comment' ? comment() : message());
      const run = sent.body.lucidInvocation, token = uuidv7();
      await action(run.id, 'claim', token);
      const done = await action(run.id, 'complete', token, { content: 'A shared answer.' });
      if (kind === 'comment') {
        await alice('DELETE', `/api/tasks/${taskId}/comments/${sent.body.id}`);
        assert.equal((await alice('GET', `/api/tasks/${taskId}/comments/${sent.body.id}`)).status, 404);
        assert.equal((await comment({ id: sent.body.id })).status, 409);
        assert.equal((await bob('GET', `/api/tasks/${taskId}/comments/${done.body.invocation.replyId}`)).status, 404);
      } else {
        await db.delete(messages).where(eq(messages.id, sent.body.id));
        assert.equal((await message({ id: sent.body.id })).status, 409);
        assert.deepEqual((await bob('GET', `/api/conversations/${conversationId}/messages?at=${done.body.invocation.replyId}`)).body, []);
      }
    }
    assert.equal((await db.select().from(lucidInvocations)).length, 2);
  });
  test('editing earlier context invalidates a running answer', async () => {
    const previous = await comment({ invokeLucid: false, content: 'An old measurement' });
    const run = (await comment()).body.lucidInvocation, token = uuidv7();
    await action(run.id, 'claim', token);
    await alice('PATCH', `/api/tasks/${taskId}/comments/${previous.body.id}`, { content: 'Corrected measurement' });
    assert.equal((await action(run.id, 'heartbeat', token)).body.invocation.status, 'invalidated');
  });
  test('revoked project access and deleted tasks invalidate work before publication', async () => {
    const sent = await bob('POST', `/api/tasks/${taskId}/comments`, { content: '@lucid help', invokeLucid: true });
    const run = sent.body.lucidInvocation, token = uuidv7();
    await bob('POST', `/api/lucid/invocations/${run.id}`, { action: 'claim', claimToken: token });
    await db.delete(projectMembers).where(eq(projectMembers.userId, BOB.id));
    const result = await bob('POST', `/api/lucid/invocations/${run.id}`, { action: 'complete', claimToken: token, content: 'No longer allowed' });
    assert.equal(result.body.invocation.status, 'invalidated');
    const own = (await comment()).body.lucidInvocation;
    await db.update(tasks).set({ deletedAt: new Date() }).where(eq(tasks.id, taskId));
    assert.equal((await action(own.id, 'claim', uuidv7())).body.invocation.status, 'invalidated');
  });
  test('blocked contacts stop new invocations and in-flight output', async () => {
    const run = (await message()).body.lucidInvocation, token = uuidv7();
    await action(run.id, 'claim', token);
    await bob('PUT', `/api/messaging-safety/blocks/${ALICE.id}`);
    assert.equal((await message()).status, 403);
    assert.equal((await action(run.id, 'complete', token, { content: 'Blocked answer' })).body.invocation.status, 'invalidated');
    assert.equal((await db.select().from(messages)).length, 1);
  });
  test('account removal cannot publish and removes queued context', async () => {
    const run = (await message()).body.lucidInvocation, token = uuidv7();
    await action(run.id, 'claim', token);
    await db.update(users).set({ clerkId: 'clerk_alice' }).where(eq(users.id, ALICE.id));
    await db.delete(projectMembers).where(eq(projectMembers.projectId, projectId));
    await db.execute(`SELECT delete_lucidity_account('${ALICE.id}'::uuid, '${ALICE.email}'::text)`);
    assert.equal((await action(run.id, 'complete', token, { content: 'Deleted account' })).status, 401);
    assert.equal((await db.select().from(lucidInvocations)).length, 0);
  });
  test('unclaimed and unsafe outputs cannot become agent messages', async () => {
    const run = (await message()).body.lucidInvocation, token = uuidv7();
    assert.equal((await action(run.id, 'complete', token, { content: 'Unclaimed' })).status, 409);
    await action(run.id, 'claim', token);
    const result = await action(run.id, 'complete', token, { content: 'kill yourself' });
    assert.equal(result.body.invocation.status, 'failed');
    assert.equal((await db.select().from(messages)).length, 1);
  });
  test('message safety applies before launching from comments or DMs', async () => {
    assert.equal((await comment({ content: '@lucid kill yourself' })).status, 400);
    assert.equal((await message({ content: '@lucid kill yourself' })).status, 422);
    assert.equal((await db.select().from(lucidInvocations)).length, 0);
  });
});
