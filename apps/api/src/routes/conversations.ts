import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import {
  conversations,
  conversationParticipants,
  messages,
  messageReceipts,
  connections,
  users,
  eq,
  and,
  or,
  sql,
  desc,
  asc,
  inArray,
  isNull,
} from '@lucidity/db';
import {
  CreateConversationSchema,
  CreateMessageSchema,
  VisibleMessagesSchema,
} from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { socialMutation, assertSocialContact, notifySocialUser, afterSocialCommit, messagingState } from '../lib/messagingSafety.js';
import { notifyUser } from '../room/index.js';
import { isObjectionableMessage } from '../lib/messageFilter.js';
import { consumeRateLimit } from '../lib/rateLimit.js';
import { findOrCreateDirectConversation } from '../lib/directMessages.js';
import { enqueueLucid, withLucidInvocations } from '../lib/lucidInvocations.js';

const router = new Hono();
router.use('*', socialMutation);

/**
 * DM conversations.
 *
 * Two authorization rules, and they are not the same rule:
 *   - to READ or POST in a conversation you must be a participant;
 *   - to CREATE one you must have an ACCEPTED connection with the other person.
 * Keeping them separate matters: removing a connection later must not retroactively
 * lock someone out of a thread they were part of, or history disappears from under
 * them. Participation is the durable fact; the connection is only the entry ticket.
 */

const MESSAGE_PAGE_SIZE = 50;

/** Conversation ids the caller participates in. */
/**
 * DMs only. A standup thread is also a conversation the person participates in,
 * but this list renders "the other participant" per row and a standup has no
 * single other — it would show up as a nameless thread with someone arbitrary's
 * face on it.
 */
async function myConversationIds(userId: string): Promise<string[]> {
  const rows = await db
    .select({ id: conversationParticipants.conversationId })
    .from(conversationParticipants)
    .innerJoin(conversations, eq(conversations.id, conversationParticipants.conversationId))
    .where(
      and(eq(conversationParticipants.userId, userId), eq(conversations.kind, 'dm')),
    );
  return rows.map((r) => r.id);
}

/** Throws-free participation check. */
async function isParticipant(
  conversationId: string,
  userId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: conversationParticipants.id })
    .from(conversationParticipants)
    .innerJoin(conversations, eq(conversations.id, conversationParticipants.conversationId))
    .where(
      and(
        eq(conversations.kind, 'dm'),
        eq(conversationParticipants.conversationId, conversationId),
        eq(conversationParticipants.userId, userId),
      ),
    );
  return Boolean(row);
}

/** Whether these two have an accepted connection, in either direction. */
async function areConnected(a: string, b: string): Promise<boolean> {
  const [row] = await db
    .select({ id: connections.id })
    .from(connections)
    .where(
      and(
        eq(connections.status, 'accepted'),
        or(
          and(eq(connections.requesterId, a), eq(connections.addresseeId, b)),
          and(eq(connections.requesterId, b), eq(connections.addresseeId, a)),
        ),
      ),
    );
  return Boolean(row);
}

async function otherParticipant(conversationId: string, userId: string) {
  const [other] = await db.select({ id: conversationParticipants.userId }).from(conversationParticipants)
    .where(and(eq(conversationParticipants.conversationId, conversationId), sql`${conversationParticipants.userId} <> ${userId}`));
  return other?.id;
}

// POST /api/conversations { handle } — find-or-create a DM.
// Find-or-create rather than create, because the client asking "let me talk to @bob"
// doesn't know whether a thread exists, and if it guessed, two taps would make two
// threads for one relationship.
router.post('/', async (c) => {
  const user = await getCurrentUser(c);

  const body = await c.req.json().catch(() => null);
  const parsed = CreateConversationSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const [target] = await db
    .select({
      id: users.id,
      handle: users.handle,
      name: users.name,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(sql`lower(${users.handle}) = ${parsed.data.handle}`);

  if (!target) return c.json({ error: 'User not found' }, 404);
  if (target.id === user.id) {
    return c.json({ error: 'You cannot message yourself' }, 400);
  }
  await assertSocialContact(user.id, target.id);
  if (!(await areConnected(user.id, target.id))) {
    return c.json({ error: 'You are not connected to that user' }, 403);
  }

  const conversation = await findOrCreateDirectConversation(user.id, target.id);
  return c.json({ ...conversation, otherUser: target }, conversation.existing ? 200 : 201);
});

// GET /api/conversations — list with last-message preview and unread count.
router.get('/', async (c) => {
  const user = await getCurrentUser(c);

  const ids = await myConversationIds(user.id);
  if (ids.length === 0) return c.json([]);

  // The other participant of each thread.
  const others = await db
    .select({
      conversationId: conversationParticipants.conversationId,
      id: users.id,
      handle: users.handle,
      name: users.name,
      avatarUrl: users.avatarUrl,
    })
    .from(conversationParticipants)
    .innerJoin(users, eq(conversationParticipants.userId, users.id))
    .where(
      and(
        inArray(conversationParticipants.conversationId, ids),
        sql`${conversationParticipants.userId} <> ${user.id}`,
      ),
    );
  const otherByConversation = new Map(others.map((o) => [o.conversationId, o]));

  // Last message per conversation. DISTINCT ON is the one-query version of this;
  // ordering by id (uuidv7, time-ordered) rather than createdAt so two messages in
  // the same millisecond can't tie and pick arbitrarily.
  const lastRows = await db
    .select({
      conversationId: messages.conversationId,
      content: messages.content,
      senderUserId: messages.senderUserId,
      senderKind: messages.senderKind,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      sql`${messages.id} in (
        select distinct on (m.conversation_id) m.id
        from messages m
        where m.conversation_id in ${ids}
        order by m.conversation_id, m.id desc
      )`,
    );
  const lastByConversation = new Map(
    lastRows.map((m) => [m.conversationId, m]),
  );

  // Unread = my receipts with no readAt.
  const unreadRows = await db
    .select({
      conversationId: messages.conversationId,
      n: sql<number>`count(*)::int`,
    })
    .from(messageReceipts)
    .innerJoin(messages, eq(messageReceipts.messageId, messages.id))
    .where(
      and(
        eq(messageReceipts.userId, user.id),
        isNull(messageReceipts.readAt),
        inArray(messages.conversationId, ids),
      ),
    )
    .groupBy(messages.conversationId);
  const unreadByConversation = new Map(
    unreadRows.map((r) => [r.conversationId, r.n]),
  );

  // Drop threads whose other participant no longer exists. `users` cascades to
  // `conversation_participants`, so deleting an account leaves a one-sided DM behind —
  // which rendered as a row labelled "Unknown" with a '?' avatar and nothing you could do
  // with it. There's no one to message, so it isn't a conversation any more.
  const alive = ids.filter((id) => otherByConversation.has(id));

  const list = alive.map((id) => {
    const last = lastByConversation.get(id);
    return {
      id,
      otherUser: otherByConversation.get(id) ?? null,
      lastMessage: last
        ? {
            content: last.content,
            senderUserId: last.senderUserId,
            senderKind: last.senderKind,
            createdAt: last.createdAt,
          }
        : null,
      unreadCount: unreadByConversation.get(id) ?? 0,
    };
  });

  // Most recently active first; a thread with no messages yet sorts by its own id so
  // a just-created empty conversation still appears at the top where the user left it.
  list.sort((a, b) => {
    const at = a.lastMessage?.createdAt?.getTime() ?? 0;
    const bt = b.lastMessage?.createdAt?.getTime() ?? 0;
    if (at !== bt) return bt - at;
    return a.id < b.id ? 1 : -1;
  });

  return c.json(list);
});

// GET /api/conversations/:id/messages?before=<id> — participants only, oldest-first
// within the page. Pagination keys on the uuidv7 id, not createdAt.
router.get('/:id/messages', async (c) => {
  const user = await getCurrentUser(c);
  const conversationId = c.req.param('id');

  if (!(await isParticipant(conversationId, user.id))) {
    // 404 rather than 403 — a non-participant shouldn't learn the thread exists.
    return c.json({ error: 'Conversation not found' }, 404);
  }

  const before = c.req.query('before');
  const at = c.req.query('at');
  if (at && !z.uuid().safeParse(at).success) return c.json({ error: 'Invalid message link' }, 400);
  const limit = Math.min(
    Number(c.req.query('limit')) || MESSAGE_PAGE_SIZE,
    MESSAGE_PAGE_SIZE,
  );

  const rows = await db
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      senderUserId: messages.senderUserId,
      senderKind: messages.senderKind,
      content: messages.content,
      replyToId: messages.replyToId,
      createdAt: messages.createdAt,
      authorHandle: users.handle,
      taskId: messages.taskId,
      commentId: messages.commentId,
      authorName: users.name,
      authorAvatarUrl: users.avatarUrl,
    })
    .from(messages)
    .innerJoin(users, eq(messages.senderUserId, users.id))
    .where(
      at ? and(eq(messages.conversationId, conversationId), eq(messages.id, at)) : before
        ? and(
            eq(messages.conversationId, conversationId),
            sql`${messages.id} < ${before}`,
          )
        : eq(messages.conversationId, conversationId),
    )
    .orderBy(desc(messages.id))
    .limit(limit);

  // Fetched newest-first so the page is the newest `limit`; returned oldest-first
  // because that's the order a thread renders in.
  return c.json(await withLucidInvocations(rows.reverse(), user.id));
});

// POST /api/conversations/:id/messages { content, id? } — send.
// Accepts a client-supplied uuidv7 so an optimistic bubble keeps its identity and a
// retry can't double-post. Without that, a flaky network turns one message into two.
router.post('/:id/messages', async (c) => {
  const user = await getCurrentUser(c);
  const conversationId = c.req.param('id');

  if (!(await isParticipant(conversationId, user.id))) {
    return c.json({ error: 'Conversation not found' }, 404);
  }
  const peer = await otherParticipant(conversationId, user.id);
  if (!peer) return c.json({ error: 'Conversation not found' }, 404);
  await assertSocialContact(user.id, peer, true);

  const body = await c.req.json().catch(() => null);
  const parsed = CreateMessageSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  if (body?.id !== undefined && !z.uuid().safeParse(body.id).success) {
    return c.json({ error: 'Invalid message ID' }, 400);
  }
  const clientId = typeof body?.id === 'string' ? body.id : null;
  if (clientId) {
    const [existing] = await db.select().from(messages).where(eq(messages.id, clientId));
    if (existing) {
      if (existing.conversationId !== conversationId || existing.senderUserId !== user.id ||
          existing.content !== parsed.data.content || existing.replyToId !== (parsed.data.replyToId ?? null) || existing.taskId || existing.commentId) {
        return c.json({ error: 'Message ID is already in use' }, 409);
      }
      return c.json((await withLucidInvocations([existing], user.id))[0], 200);
    }
  }

  if (isObjectionableMessage(parsed.data.content)) {
    return c.json({ error: 'This message contains abusive content. Edit it before sending.', code: 'MESSAGE_FILTERED' }, 422);
  }
  if (!consumeRateLimit(`dm-send:${user.id}`, 60, 60_000)) {
    return c.json({ error: 'Too many messages. Please wait a minute.' }, 429);
  }

  if (parsed.data.replyToId) {
    const [parent] = await db.select().from(messages).where(and(eq(messages.id, parsed.data.replyToId), eq(messages.conversationId, conversationId)));
    if (!parent) return c.json({ error: 'Reply source not found' }, 404);
  }

  const messageId = clientId ?? uuidv7();
  const [created] = await db
    .insert(messages)
    .values({
      id: messageId,
      conversationId,
      senderUserId: user.id,
      senderKind: 'human',
      content: parsed.data.content,
      replyToId: parsed.data.replyToId,
    })
    .returning();

  const lucidInvocation = await enqueueLucid(created!, parsed.data.invokeLucid === true && body?.senderKind !== 'agent', parsed.data.invocationTimeZone);

  // A receipt per OTHER participant. The sender gets none — their own message is
  // trivially read by them, and omitting it keeps unread counts a plain row count.
  const recipients = await db
    .select({ userId: conversationParticipants.userId })
    .from(conversationParticipants)
    .where(
      and(
        eq(conversationParticipants.conversationId, conversationId),
        sql`${conversationParticipants.userId} <> ${user.id}`,
      ),
    );
  if (recipients.length > 0) {
    await db.insert(messageReceipts).values(
      recipients.map((r) => ({
        id: uuidv7(),
        messageId,
        userId: r.userId,
      })),
    );
  }

  // Live delivery. Strictly AFTER the commit above, so the socket is an accelerator
  // and never the only copy — a frame lost to a half-open socket costs immediacy,
  // not the message.
  //
  // The frame carries the whole message rather than just its id. Sending only an id
  // would make every message cost a round-trip before it could render, which is
  // precisely what stops chat feeling live; and since the server already holds the
  // content (this is not an E2E path, unlike the daemon relay) there's nothing gained
  // by withholding it. The database is still authoritative — a client reconciles on
  // its next fetch and drops duplicates by id.
  afterSocialCommit(() => {
    const undelivered: string[] = [];
    for (const r of recipients) {
      const ok = notifyUser(r.userId, {
        type: 'message',
        conversationId,
        message: {
          ...created,
          authorHandle: user.handle,
          authorName: user.name,
          authorAvatarUrl: user.avatarUrl,
        },
      });
      if (!ok) undelivered.push(r.userId);
    }

    // Where #363 hooks in: these recipients had no phone attached, so they need a push
    // notification instead. Returned rather than logged so the caller (and a test) can
    // see the socket-or-push decision that was actually made.
    c.res = c.json({ ...created, lucidInvocation, undelivered }, 201);
  });
  return c.json({ ...created, lucidInvocation }, 201);
});

// POST /api/conversations/:id/typing — ephemeral, fans out to the other participants
// and persists NOTHING. Deliberately not a message: a typing indicator that outlives
// the moment is worse than none, so there's no table and no retry. If the recipient
// has no socket the frame is simply dropped.
router.post('/:id/typing', async (c) => {
  const user = await getCurrentUser(c);
  const conversationId = c.req.param('id');

  if (!(await isParticipant(conversationId, user.id))) {
    return c.json({ error: 'Conversation not found' }, 404);
  }
  const peer = await otherParticipant(conversationId, user.id);
  if (!peer) return c.json({ error: 'Conversation not found' }, 404);
  await assertSocialContact(user.id, peer, true);

  const others = await db
    .select({ userId: conversationParticipants.userId })
    .from(conversationParticipants)
    .where(
      and(
        eq(conversationParticipants.conversationId, conversationId),
        sql`${conversationParticipants.userId} <> ${user.id}`,
      ),
    );

  afterSocialCommit(() => {
    let notified = 0;
    for (const o of others) {
      if (notifyUser(o.userId, {
        type: 'typing', conversationId, userId: user.id, handle: user.handle,
      })) notified += 1;
    }
    c.res = c.json({ notified });
  });
  return c.json({ notified: 0 });
});

// POST /api/conversations/:id/read — mark everything up to `upTo` (or all) as read.
// Sets deliveredAt too when it's still null: a client that read a message obviously
// received it, and leaving delivered null would make delivery counts wrong.
router.post('/:id/read', c => acknowledgeRead(c, false));
// Separate endpoint so a new client never sends exact IDs to an older server
// that interprets an unknown body as permission to mark the entire thread.
router.post('/:id/read-visible', c => acknowledgeRead(c, true));

async function acknowledgeRead(c: Context, exact: boolean) {
  const user = await getCurrentUser(c);
  const conversationId = c.req.param('id');

  if (!(await isParticipant(conversationId, user.id))) {
    return c.json({ error: 'Conversation not found' }, 404);
  }
  const peer = await otherParticipant(conversationId, user.id);
  if (!peer || !(await messagingState(user.id, peer)).canMessage) return c.json({ read: 0 });

  const body = await c.req.json().catch(() => null);
  const visible = exact ? VisibleMessagesSchema.safeParse(body) : undefined;
  if (visible && !visible.success) return c.json({ error: 'Invalid visible message IDs' }, 400);
  const upTo = !exact && typeof body?.upTo === 'string' ? body.upTo : null;
  if (upTo && !z.uuid().safeParse(upTo).success) return c.json({ error: 'Invalid message ID' }, 400);

  const mine = db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(eq(messages.conversationId, conversationId),
        visible?.success ? inArray(messages.id, visible.data.messageIds) : upTo ? sql`${messages.id} <= ${upTo}` : undefined),
    );

  const now = new Date();
  const updated = await db
    .update(messageReceipts)
    .set({
      readAt: now,
      deliveredAt: sql`coalesce(${messageReceipts.deliveredAt}, ${now})`,
    })
    .where(
      and(
        eq(messageReceipts.userId, user.id),
        isNull(messageReceipts.readAt),
        inArray(messageReceipts.messageId, mine),
      ),
    )
    .returning({ messageId: messageReceipts.messageId });

  // Tell the other side their ticks moved. Without this the sender's second tick only
  // appears on their next fetch, which is the difference between ticks that feel live
  // and ticks that feel broken.
  if (updated.length > 0) {
    const others = await db
      .select({ userId: conversationParticipants.userId })
      .from(conversationParticipants)
      .where(
        and(
          eq(conversationParticipants.conversationId, conversationId),
          sql`${conversationParticipants.userId} <> ${user.id}`,
        ),
      );
    const event = {
      type: 'read',
      conversationId,
      byUserId: user.id,
      messageIds: updated.map((u) => u.messageId),
      at: now.toISOString(),
    };
    for (const o of others) notifySocialUser(o.userId, event);
    notifySocialUser(user.id, event);
  }

  return c.json({ read: updated.length });
}

// GET /api/conversations/:id/receipts — per-message state for MY sent messages, so
// the thread can render ticks. Only the sender needs this, so it only reports on
// messages the caller sent.
router.get('/:id/receipts', async (c) => {
  const user = await getCurrentUser(c);
  const conversationId = c.req.param('id');

  if (!(await isParticipant(conversationId, user.id))) {
    return c.json({ error: 'Conversation not found' }, 404);
  }
  const peer = await otherParticipant(conversationId, user.id);
  if (!peer || !(await messagingState(user.id, peer)).canMessage) return c.json([]);

  const rows = await db
    .select({
      messageId: messageReceipts.messageId,
      userId: messageReceipts.userId,
      recipientName: users.name,
      deliveredAt: messageReceipts.deliveredAt,
      readAt: messageReceipts.readAt,
    })
    .from(messageReceipts)
    .innerJoin(messages, eq(messageReceipts.messageId, messages.id))
    .innerJoin(users, eq(users.id, messageReceipts.userId))
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.senderUserId, user.id),
      ),
    )
    .orderBy(asc(messageReceipts.messageId));

  return c.json(rows);
});

export default router;
