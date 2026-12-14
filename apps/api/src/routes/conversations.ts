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
  VisibleMessagesSchema, CreateGroupChatSchema, AddGroupChatMembersSchema, GROUP_CHAT_LIMIT,
} from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { socialMutation, assertSocialContact, notifySocialUser, afterSocialCommit, messagingState } from '../lib/messagingSafety.js';
import { notifyUser } from '../room/index.js';
import { isObjectionableMessage } from '../lib/messageFilter.js';
import { consumeRateLimit } from '../lib/rateLimit.js';
import { findOrCreateDirectConversation } from '../lib/directMessages.js';
import { enqueueLucid, withLucidInvocations } from '../lib/lucidInvocations.js';
import {
  humanChatMembership, visibleChatMessage, groupChatCanMessage, assertGroupCanMessage,
  groupMemberIds, validateGroupInvite, addGroupMemberships, defaultGroupTitle, notifyGroupChange,
} from '../lib/groupChats.js';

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

router.post('/groups', async c => {
  const viewer = await getCurrentUser(c);
  const parsed = CreateGroupChatSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || parsed.data.memberIds.includes(viewer.id))
    return c.json({ error: 'Choose at least two other connections.' }, 400);
  const { id, title, memberIds } = parsed.data;
  const [existing] = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, id));
  if (existing) {
    const membership = await humanChatMembership(id, viewer.id);
    return membership?.kind === 'group' ? c.json({ id }) : c.json({ error: 'Conversation ID is already in use' }, 409);
  }
  await validateGroupInvite(viewer.id, [viewer.id], memberIds);
  await db.insert(conversations).values({ id, kind: 'group', groupVersion: 1, title: title || await defaultGroupTitle(memberIds) });
  const members = [viewer.id, ...memberIds];
  await addGroupMemberships(id, members, 1);
  notifyGroupChange(id, members);
  return c.json({ id }, 201);
});

router.post('/:id/members', async c => {
  const viewer = await getCurrentUser(c);
  const id = c.req.param('id');
  const membership = z.uuid().safeParse(id).success ? await humanChatMembership(id, viewer.id) : undefined;
  if (membership?.kind !== 'group') return c.json({ error: 'Conversation not found' }, 404);
  const parsed = AddGroupChatMembersSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Choose connections to add.' }, 400);
  const members = await groupMemberIds(id);
  const joining = parsed.data.memberIds.filter(member => !members.includes(member));
  if (!joining.length) return c.json({ added: 0 });
  if (members.length + joining.length > GROUP_CHAT_LIMIT)
    return c.json({ error: `Groups can have up to ${GROUP_CHAT_LIMIT} people.` }, 400);
  await assertGroupCanMessage(id, viewer.id);
  await validateGroupInvite(viewer.id, members, joining);
  const version = membership.groupVersion + 1;
  await db.update(conversations).set({ groupVersion: version }).where(eq(conversations.id, id));
  await addGroupMemberships(id, joining, version);
  notifyGroupChange(id, [...members, ...joining]);
  return c.json({ added: joining.length });
});

router.delete('/:id/members/me', async c => {
  const viewer = await getCurrentUser(c);
  const id = c.req.param('id');
  const membership = z.uuid().safeParse(id).success ? await humanChatMembership(id, viewer.id) : undefined;
  if (membership?.kind !== 'group') return c.json({ error: 'Conversation not found' }, 404);
  await db.delete(conversationParticipants).where(and(eq(conversationParticipants.conversationId, id), eq(conversationParticipants.userId, viewer.id)));
  notifyGroupChange(id, [viewer.id, ...await groupMemberIds(id)]);
  return c.body(null, 204);
});

// GET /api/conversations — list with last-message preview and unread count.
router.get('/', async (c) => {
  const user = await getCurrentUser(c);

  // Legacy clients expect exactly one peer and must never receive group rows.
  const kinds: Array<'dm' | 'group'> = c.req.query('groups') === 'true' ? ['dm', 'group'] : ['dm'];
  const threads = await db.select({
    id: conversations.id, kind: conversations.kind, title: conversations.title,
    joinedVersion: conversationParticipants.joinedVersion,
    canMessage: groupChatCanMessage(sql`${conversations.id}`, user.id),
  }).from(conversationParticipants)
    .innerJoin(conversations, eq(conversations.id, conversationParticipants.conversationId))
    .where(and(eq(conversationParticipants.userId, user.id), inArray(conversations.kind, kinds)));
  const ids = threads.map(thread => thread.id);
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
        sql`exists (select 1 from conversation_participants viewer
          where viewer.conversation_id = ${conversationParticipants.conversationId} and viewer.user_id = ${user.id})`,
      ),
    );
  const peopleByConversation = new Map<string, Array<Omit<(typeof others)[number], 'conversationId'>>>();
  for (const { conversationId, ...person } of others) {
    const people = peopleByConversation.get(conversationId) ?? [];
    people.push(person);
    peopleByConversation.set(conversationId, people);
  }

  // Last message per conversation. DISTINCT ON is the one-query version of this;
  // ordering by id (uuidv7, time-ordered) rather than createdAt so two messages in
  // the same millisecond can't tie and pick arbitrarily.
  const lastRows = await db
    .selectDistinctOn([messages.conversationId], {
      conversationId: messages.conversationId,
      content: messages.content,
      senderUserId: messages.senderUserId,
      senderKind: messages.senderKind,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(and(inArray(messages.conversationId, ids), visibleChatMessage(user.id)))
    .orderBy(messages.conversationId, desc(messages.id));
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
        visibleChatMessage(user.id),
      ),
    )
    .groupBy(messages.conversationId);
  const unreadByConversation = new Map(
    unreadRows.map((r) => [r.conversationId, r.n]),
  );

  const list = threads.flatMap(thread => {
    const { id } = thread;
    const members = peopleByConversation.get(id) ?? [];
    const otherUser = members.find(person => person.id !== user.id);
    if (!members.some(person => person.id === user.id) || (thread.kind === 'dm' && !otherUser)) return [];
    const last = lastByConversation.get(id);
    const common = {
      id,
      lastMessage: last ? {
        content: last.content, senderUserId: last.senderUserId, senderKind: last.senderKind, createdAt: last.createdAt,
      } : null,
      unreadCount: unreadByConversation.get(id) ?? 0,
    };
    return [{ ...common, ...(thread.kind === 'group' ? {
      kind: 'group', title: thread.title, members, joinedVersion: thread.joinedVersion, canMessage: thread.canMessage,
    } : { otherUser }) }];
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

  if (!z.uuid().safeParse(conversationId).success || !(await humanChatMembership(conversationId, user.id))) {
    // 404 rather than 403 — a non-participant shouldn't learn the thread exists.
    return c.json({ error: 'Conversation not found' }, 404);
  }

  const before = c.req.query('before');
  const at = c.req.query('at');
  if ((at && !z.uuid().safeParse(at).success) || (before && !z.uuid().safeParse(before).success)) return c.json({ error: 'Invalid message link' }, 400);
  const limit = Math.min(Math.max(1, Math.floor(Number(c.req.query('limit')) || MESSAGE_PAGE_SIZE)), MESSAGE_PAGE_SIZE);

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
    .where(and(eq(messages.conversationId, conversationId), visibleChatMessage(user.id),
      at ? eq(messages.id, at) : before ? sql`${messages.id} < ${before}` : undefined))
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

  const membership = z.uuid().safeParse(conversationId).success ? await humanChatMembership(conversationId, user.id) : undefined;
  if (!membership) return c.json({ error: 'Conversation not found' }, 404);
  const group = membership.kind === 'group';
  if (group) await assertGroupCanMessage(conversationId, user.id);
  else {
    const peer = await otherParticipant(conversationId, user.id);
    if (!peer) return c.json({ error: 'Conversation not found' }, 404);
    await assertSocialContact(user.id, peer, true);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = CreateMessageSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  if (group && parsed.data.invokeLucid) return c.json({ error: 'Lucid is available in direct chats.' }, 400);
  if (parsed.data.joinedVersion !== undefined && (!group || parsed.data.joinedVersion !== membership.joinedVersion)) {
    return c.json({ error: 'Your group membership changed. Open the conversation again to send a message.' }, 409);
  }

  if (body?.id !== undefined && !z.uuid().safeParse(body.id).success) {
    return c.json({ error: 'Invalid message ID' }, 400);
  }
  const clientId = typeof body?.id === 'string' ? body.id : null;
  if (clientId) {
    const [existing] = await db.select().from(messages).where(eq(messages.id, clientId));
    if (existing) {
      if (existing.conversationId !== conversationId || existing.senderUserId !== user.id ||
          (group && (existing.groupVersion ?? 0) < membership.joinedVersion) || existing.content !== parsed.data.content || existing.replyToId !== (parsed.data.replyToId ?? null) || existing.taskId || existing.commentId) {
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
    const [parent] = await db.select().from(messages).where(and(eq(messages.id, parsed.data.replyToId), eq(messages.conversationId, conversationId), visibleChatMessage(user.id)));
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
      groupVersion: group ? membership.groupVersion : null,
      content: parsed.data.content,
      replyToId: parsed.data.replyToId,
    })
    .returning();

  const lucidInvocation = group ? undefined : await enqueueLucid(created!, parsed.data.invokeLucid === true && body?.senderKind !== 'agent', parsed.data.invocationTimeZone);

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

  if (group) {
    notifyGroupChange(conversationId, [user.id, ...recipients.map(row => row.userId)]);
    return c.json(created, 201);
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

  if (!z.uuid().safeParse(conversationId).success || (await humanChatMembership(conversationId, user.id))?.kind !== 'dm') {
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

  const membership = z.uuid().safeParse(conversationId).success ? await humanChatMembership(conversationId, user.id) : undefined;
  if (!membership || (!exact && membership.kind !== 'dm')) return c.json({ error: 'Conversation not found' }, 404);
  if (membership.kind === 'group') await assertGroupCanMessage(conversationId, user.id);
  else {
    const peer = await otherParticipant(conversationId, user.id);
    if (!peer || !(await messagingState(user.id, peer)).canMessage) return c.json({ read: 0 });
  }

  const body = await c.req.json().catch(() => null);
  const visible = exact ? VisibleMessagesSchema.safeParse(body) : undefined;
  if (visible && !visible.success) return c.json({ error: 'Invalid visible message IDs' }, 400);
  const upTo = !exact && typeof body?.upTo === 'string' ? body.upTo : null;
  if (upTo && !z.uuid().safeParse(upTo).success) return c.json({ error: 'Invalid message ID' }, 400);

  const mine = db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(eq(messages.conversationId, conversationId), visibleChatMessage(user.id),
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
    if (membership.kind === 'group') {
      const authors = await db.selectDistinct({ id: messages.senderUserId })
        .from(messages)
        .innerJoin(conversationParticipants, and(eq(conversationParticipants.conversationId, messages.conversationId),
          eq(conversationParticipants.userId, messages.senderUserId),
          sql`${messages.groupVersion} >= ${conversationParticipants.joinedVersion}`))
        .where(and(inArray(messages.id, updated.map(row => row.messageId)), visibleChatMessage(user.id)));
      notifyGroupChange(conversationId, [user.id, ...authors.map(row => row.id)]);
      return c.json({ read: updated.length });
    }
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

  const membership = z.uuid().safeParse(conversationId).success ? await humanChatMembership(conversationId, user.id) : undefined;
  if (!membership) return c.json({ error: 'Conversation not found' }, 404);
  if (membership.kind === 'dm') {
    const peer = await otherParticipant(conversationId, user.id);
    if (!peer || !(await messagingState(user.id, peer)).canMessage) return c.json([]);
  }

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
        visibleChatMessage(user.id),
      ),
    )
    .orderBy(asc(messageReceipts.messageId));

  return c.json(rows);
});

export default router;
