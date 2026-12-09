import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import { db } from '../lib/db.js';
import { comments, tasks, users, projects, eq, and, sql } from '@lucidity/db';
import { CreateCommentSchema, UpdateCommentSchema, taskIdentifier } from '@lucidity/shared';
import { getCurrentUser, callerUsedApiKey } from '../lib/auth.js';
import {
  deriveAuthorKind,
  sourceForAuthorKind,
  agentDetailsForAuthorKind,
} from '../lib/attribution.js';
import { assertSocialContact } from '../lib/messagingSafety.js';
import { assertTaskAccess, taskReaders } from '../lib/authz.js';
import { notifyAll } from '../lib/notify.js';
import { commentMutation, mentionCandidates, notifyCommentMentions, withCommentMentions } from '../lib/commentMentions.js';
import { enqueueLucid, lucidIdentityAvailable, withLucidInvocations } from '../lib/lucidInvocations.js';

const router = new Hono();

// GET /api/tasks/:taskId/comments
router.get('/:taskId/comments', async (c) => {
  const user = await getCurrentUser(c);
  const taskId = c.req.param('taskId');

  // Verify the task exists and the user may read it
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));

  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'read');

  // A ceiling, not pagination. This was an unbounded scan, and Lucid writes comments
  // through the MCP, so a task it keeps working reaches a big number faster than a person
  // would. Nothing is near it today (365 comments in total, 12 on the busiest task); a task
  // that ever hits it wants a paginated envelope, which is a client change too.
  const limit = Math.min(
    Math.max(parseInt(c.req.query('limit') || '200', 10) || 200, 1),
    500,
  );

  // Join the author so the client can render their real name + avatar (not just the
  // current logged-in user). leftJoin keeps the comment even if the user row is missing.
  const result = await db
    .select({
      id: comments.id,
      taskId: comments.taskId,
      userId: comments.userId,
      content: comments.content,
      replyToId: comments.replyToId,
      source: comments.source,
      createdAt: comments.createdAt,
      updatedAt: comments.updatedAt,
      authorKind: comments.authorKind,
      agentProvider: comments.agentProvider,
      agentModel: comments.agentModel,
      agentClient: comments.agentClient,
      authorName: users.name,
      authorAvatarUrl: users.avatarUrl,
      authorHandle: users.handle,
    })
    .from(comments)
    .leftJoin(users, eq(comments.userId, users.id))
    .where(eq(comments.taskId, taskId))
    // Newest first so a thread at the ceiling keeps the recent conversation instead of its
    // opening lines, then reversed so the client still reads it oldest-first as before.
    .orderBy(sql`${comments.createdAt} DESC`)
    .limit(limit);

  return c.json(await withLucidInvocations(await withCommentMentions(result.reverse()), user.id));
});

// Only project participants who can read this particular task are suggested.
router.get('/:taskId/comment-mentions', async (c) => {
  const user = await getCurrentUser(c);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, c.req.param('taskId')));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');
  const query = (c.req.query('q') ?? '').slice(0, 100);
  const people = await mentionCandidates(task, user.id, query);
  return c.json('lucid'.startsWith(query.toLowerCase()) && await lucidIdentityAvailable()
    ? [{ kind: 'lucid', name: 'Lucid', handle: 'lucid' }, ...people] : people);
});

// Fetch an anchored comment even when it is older than the list's ceiling.
router.get('/:taskId/comments/:commentId', async (c) => {
  const user = await getCurrentUser(c);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, c.req.param('taskId')));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'read');
  const [row] = await db.select({ comment: comments, authorName: users.name,
    authorHandle: users.handle, authorAvatarUrl: users.avatarUrl }).from(comments)
    .leftJoin(users, eq(comments.userId, users.id))
    .where(and(eq(comments.id, c.req.param('commentId')), eq(comments.taskId, task.id)));
  if (!row) return c.json({ error: 'Comment not found' }, 404);
  const { comment, ...author } = row;
  return c.json((await withLucidInvocations(await withCommentMentions([{ ...comment, ...author }]), user.id))[0]);
});

// POST /api/tasks/:taskId/comments
router.post('/:taskId/comments', commentMutation, async (c) => {
  const user = await getCurrentUser(c);
  const taskId = c.req.param('taskId');

  // Verify the task exists and the user may write to it
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));

  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');

  const body = await c.req.json();
  const parsed = CreateCommentSchema.safeParse(body);

  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const id = parsed.data.id ?? uuidv7();
  if (parsed.data.id) {
    const [existing] = await db.select().from(comments).where(eq(comments.id, id));
    if (existing) {
      if (existing.taskId !== task.id || existing.userId !== user.id || existing.content !== parsed.data.content || existing.replyToId !== (parsed.data.replyToId ?? null))
        return c.json({ error: 'Comment id already used' }, 409);
      return c.json({ ...(await withLucidInvocations(await withCommentMentions([existing]), user.id))[0], authorName: user.name,
        authorHandle: user.handle, authorAvatarUrl: user.avatarUrl });
    }
  }

  if (parsed.data.replyToId) {
    const [parent] = await db.select().from(comments).where(and(eq(comments.id, parsed.data.replyToId), eq(comments.taskId, taskId)));
    if (!parent) return c.json({ error: 'Reply source not found' }, 404);
    if (parent.userId !== user.id) await assertSocialContact(user.id, parent.userId);
  }

  // Attribution is DERIVED, never taken from the body. `{ ...parsed.data }` used to spread
  // the client's `source` straight into the row, so anything holding a user's Clerk session
  // could post a comment signed as Lucid. Now a 'claude' claim is only honoured from an
  // API-key caller; an app session is a person by definition.
  //
  // Deliberately not "API key ⇒ agent": API keys are also how iOS Shortcuts capture, and
  // that's a human. The key unlocks the claim, the caller still has to make it.
  const authorKind = deriveAuthorKind({
    viaApiKey: callerUsedApiKey(c),
    claimsAgent: parsed.data.source === 'claude',
  });
  const source = sourceForAuthorKind(authorKind);
  const agentDetails = agentDetailsForAuthorKind(authorKind, parsed.data);

  const [newComment] = await db
    .insert(comments)
    .values({
      id, taskId, userId: user.id, content: parsed.data.content,
      source, authorKind, ...agentDetails, replyToId: parsed.data.replyToId,
    })
    .returning();

  const mentions = await notifyCommentMentions(task, newComment, user);
  const lucidInvocation = await enqueueLucid(newComment!, parsed.data.invokeLucid === true && parsed.data.source !== 'claude', parsed.data.invocationTimeZone);

  // The people this concerns: whoever raised it and whoever is doing it. `notify`
  // drops the actor's own row, so commenting on your own task tells nobody.
  //
  // This is the event procurement actually needs — "still waiting on the vendor"
  // or "this is urgent now" has to reach the buyer, and today it reaches nobody
  // unless they happen to open the ticket.
  const [commentProject] = task.projectId
    ? await db
        .select({ key: projects.key })
        .from(projects)
        .where(eq(projects.id, task.projectId))
    : [];
  const label = taskIdentifier(commentProject?.key, task.taskNumber);
  const concerned = (await taskReaders([task.userId, task.assigneeId], task))
    .filter((userId) => !mentions.some((mention) => mention.userId === userId));
  await notifyAll(concerned, {
    kind: 'commented',
    summary: `${user.name} on ${label ?? task.title}: ${parsed.data.content.slice(0, 80)}`,
    targetType: 'task',
    targetId: task.id,
    commentId: id,
    actorId: user.id,
  });

  // Echo the author's identity so the new comment renders it immediately.
  return c.json(
    {
      ...newComment,
      lucidInvocation,
      mentions,
      authorName: user.name,
      authorAvatarUrl: user.avatarUrl,
      authorHandle: user.handle,
    },
    201,
  );
});

// PATCH /api/tasks/:taskId/comments/:commentId
router.patch('/:taskId/comments/:commentId', commentMutation, async (c) => {
  const user = await getCurrentUser(c);
  const taskId = c.req.param('taskId');
  const commentId = c.req.param('commentId');

  // Verify the task exists and the user may write to it
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));

  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');

  const body = await c.req.json();
  const parsed = UpdateCommentSchema.safeParse(body);

  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const [updated] = await db
    .update(comments)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(
      and(
        eq(comments.id, commentId),
        eq(comments.taskId, taskId),
        eq(comments.userId, user.id),
      ),
    )
    .returning();

  if (!updated) return c.json({ error: 'Comment not found' }, 404);
  return c.json({ ...updated, mentions: await notifyCommentMentions(task, updated, user) });
});

// DELETE /api/tasks/:taskId/comments/:commentId
router.delete('/:taskId/comments/:commentId', commentMutation, async (c) => {
  const user = await getCurrentUser(c);
  const taskId = c.req.param('taskId');
  const commentId = c.req.param('commentId');

  // Verify the task exists and the user may write to it
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));

  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');

  const [deleted] = await db
    .delete(comments)
    .where(
      and(
        eq(comments.id, commentId),
        eq(comments.taskId, taskId),
        eq(comments.userId, user.id),
      ),
    )
    .returning();

  if (!deleted) return c.json({ error: 'Comment not found' }, 404);
  return c.body(null, 204);
});

export default router;
