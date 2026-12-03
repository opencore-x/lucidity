import { z } from 'zod';

export const NOTIFICATION_KINDS = ['assigned', 'commented', 'stale', 'digest', 'mentioned', 'webhook'] as const;
export const NOTIFICATION_TARGETS = ['task', 'request', 'organization', 'proposal', 'automation'] as const;

/**
 * Who did it, for the row's avatar. Absent when it was Lucid, which is how the
 * row knows to show the mark instead.
 */
export const NotificationActorSchema = z.object({
  id: z.uuidv7(),
  name: z.string(),
  handle: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});

export const NotificationSchema = z.object({
  id: z.uuidv7(),
  userId: z.uuidv7(),
  kind: z.enum(NOTIFICATION_KINDS),
  summary: z.string(),
  targetType: z.enum(NOTIFICATION_TARGETS),
  targetId: z.uuidv7(),
  commentId: z.uuidv7().nullish(),
  actorId: z.uuidv7().nullable(),
  actor: NotificationActorSchema.nullable().optional(),
  readAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
});

/** What the badge needs, and nothing else — it runs on every foreground. */
export const UnreadCountSchema = z.object({ unread: z.number() });
