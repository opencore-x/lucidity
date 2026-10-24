import { z } from 'zod';
import { RecurrenceTimeZoneSchema } from '../recurrence.js';
import { COMMENT_SOURCE_VALUES, SENDER_KINDS } from '../constants.js';
import { LucidInvocationSchema } from '../lucidInvocations.js';

export const CreateCommentSchema = z.object({
  /** Stable draft id makes retrying a lost response safe. */
  id: z.uuidv7().optional(),
  content: z.string().min(1),
  /** New composer submissions opt in; imports and historical retries never launch work. */
  invokeLucid: z.boolean().optional(),
  invocationTimeZone: RecurrenceTimeZoneSchema.optional(),
  replyToId: z.uuid().nullish(),
  /**
   * A REQUEST, not a fact. The server decides the stored value and only honours a
   * 'claude' claim from an API-key caller — a Clerk-authenticated app session is a person
   * by definition and cannot label its own comment as Lucid's. Kept on the create shape
   * because the MCP server already sends it.
   */
  source: z.enum(COMMENT_SOURCE_VALUES).default('user'),
  /** Optional provider claim for agent comments; never inferred from legacy source. */
  agentProvider: z.enum(['claude', 'codex']).nullable().optional(),
  /** Caller-reported display metadata; a host app does not identify its model. */
  agentModel: z.string().trim().min(1).max(100).nullable().optional(),
  agentClient: z.string().trim().min(1).max(100).nullable().optional(),
});

export const CommentSchema = CreateCommentSchema.extend({
  id: z.uuidv7(),
  taskId: z.uuidv7(),
  userId: z.uuidv7(),
  source: z.enum(COMMENT_SOURCE_VALUES),
  /**
   * Human or agent, derived server-side from how the caller authenticated. This is the
   * one to branch on for display; `source` is the legacy field kept for the web panel.
   */
  authorKind: z.enum(SENDER_KINDS),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  // Joined from the author's `users` row (read-side only; absent on optimistic/create
  // responses, hence optional). Lets the client render the real name + avatar.
  authorName: z.string().nullable().optional(),
  authorAvatarUrl: z.string().nullable().optional(),
  /** The author's @handle, joined. Null for a user who hasn't claimed one yet, so the
   *  display has to fall back to their name rather than rendering a bare '@'. */
  authorHandle: z.string().nullable().optional(),
  mentions: z.array(z.object({ userId: z.uuidv7(), handle: z.string() })).optional(),
  lucidInvocation: LucidInvocationSchema.optional(),
});

export const UpdateCommentSchema = z.object({
  content: z.string().min(1),
});
