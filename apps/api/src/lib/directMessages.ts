import { uuidv7 } from 'uuidv7';
import {
  conversations,
  conversationParticipants,
  and,
  eq,
  sql,
} from '@lucidity/db';
import { db } from './db.js';

/** Caller holds the social-write lock and has checked messaging access. */
export async function findOrCreateDirectConversation(
  me: string,
  other: string,
): Promise<{ id: string; existing: boolean }> {
  const [shared] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.kind, 'dm'),
        sql`(SELECT count(*) FROM conversation_participants p WHERE p.conversation_id = ${conversations.id}) = 2`,
        sql`${conversations.id} IN (
      SELECT conversation_id FROM conversation_participants
      WHERE user_id IN (${me}::uuid, ${other}::uuid)
      GROUP BY conversation_id HAVING count(*) = 2
    )`,
      ),
    )
    .orderBy(conversations.id)
    .limit(1);
  if (shared) return { id: shared.id, existing: true };

  const id = uuidv7();
  await db.insert(conversations).values({ id });
  await db.insert(conversationParticipants).values([
    { id: uuidv7(), conversationId: id, userId: me },
    { id: uuidv7(), conversationId: id, userId: other },
  ]);
  return { id, existing: false };
}
