import { and, conversations, conversationParticipants, eq, inArray, messages, sql, users, type SQL } from '@lucidity/db';
import { uuidv7 } from 'uuidv7';
import { db } from './db.js';
import { createError } from './errors.js';
import { assertSocialContact, notifySocialUser } from './messagingSafety.js';

export async function humanChatMembership(id: string, viewer: string) {
  const [membership] = await db.select({
    kind: conversations.kind,
    title: conversations.title,
    groupVersion: conversations.groupVersion,
    joinedVersion: conversationParticipants.joinedVersion,
  }).from(conversationParticipants)
    .innerJoin(conversations, eq(conversations.id, conversationParticipants.conversationId))
    .where(and(eq(conversations.id, id), eq(conversationParticipants.userId, viewer),
      inArray(conversations.kind, ['dm', 'group'])));
  return membership;
}

// The predicate is checked in every content query, even when the caller already
// loaded membership. Joining never grants visibility to a prior group version.
export function visibleChatMessage(viewer: string): SQL {
  return sql`exists (
    select 1 from conversation_participants cp
    where cp.conversation_id = ${messages.conversationId} and cp.user_id = ${viewer}
      and (${messages.groupVersion} is null or ${messages.groupVersion} >= cp.joined_version)
  )`;
}

export function groupChatCanMessage(id: SQL | string, viewer: string): SQL<boolean> {
  return sql<boolean>`not exists (
    select 1 from conversation_participants cp
    join user_blocks b on (b.user_id = ${viewer} and b.blocked_user_id = cp.user_id)
      or (b.blocked_user_id = ${viewer} and b.user_id = cp.user_id)
    where cp.conversation_id = ${id}
  ) and not exists (
    select 1 from conversation_participants cp
    join messaging_restrictions r on r.user_id = cp.user_id
    where cp.conversation_id = ${id}
  )`;
}

export async function assertGroupCanMessage(id: string, viewer: string) {
  const [row] = await db.select({ allowed: groupChatCanMessage(id, viewer) }).from(conversations).where(eq(conversations.id, id));
  if (!row?.allowed) throw createError('MESSAGING_UNAVAILABLE', 'Messaging is unavailable for this conversation.', 403);
}

export async function groupMemberIds(id: string) {
  const rows = await db.select({ id: conversationParticipants.userId }).from(conversationParticipants)
    .where(eq(conversationParticipants.conversationId, id));
  return rows.map(row => row.id);
}

export async function validateGroupInvite(inviter: string, existing: string[], joining: string[]) {
  // Only the inviter needs a connection to each new member; the members can be
  // strangers to each other. A block between any pair still prevents the invitation.
  for (const id of joining) await assertSocialContact(inviter, id, true);
  const ids = [...existing, ...joining];
  const blocked = await db.execute(sql`select 1 from user_blocks
    where user_id in ${ids} and blocked_user_id in ${ids} limit 1`);
  if (blocked.rows.length) throw createError('MESSAGING_UNAVAILABLE', 'These people cannot be added to the same chat.', 403);
}

export async function addGroupMemberships(id: string, ids: string[], version: number) {
  await db.insert(conversationParticipants).values(ids.map(userId => ({
    id: uuidv7(), conversationId: id, userId, joinedVersion: version,
  })));
}

export async function defaultGroupTitle(ids: string[]) {
  const people = await db.select({ name: users.name }).from(users).where(inArray(users.id, ids));
  return (people.map(person => person.name).join(', ') || 'Group chat').slice(0, 120);
}

export function notifyGroupChange(id: string, recipients: readonly string[]) {
  // An invalidation carries no message, sender, or receipt details. Clients
  // refresh through the authorizing endpoints, and legacy clients ignore it.
  for (const userId of new Set(recipients)) notifySocialUser(userId, { type: 'group_changed', conversationId: id });
}
