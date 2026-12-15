import { z } from 'zod';
import { RecurrenceTimeZoneSchema } from '../recurrence.js';
import { SENDER_KINDS, MESSAGE_MAX_LENGTH } from '../constants.js';
import { HandleSchema } from './user.js';
import { LucidInvocationSchema } from '../lucidInvocations.js';

// A conversation is just an id plus its participants — no title, no type, no owner.
// v1 only ever creates 2-participant DMs, but the table is not shaped as "userA/userB"
// so that group threads don't need a migration, only new rows.
//
// Messages live in the same file because a message has no life outside its
// conversation: nothing looks one up on its own, and the two schemas change together.
export const ConversationSchema = z.object({
  id: z.uuidv7(),
  createdAt: z.coerce.date(),
});

// Starting a DM. Find-or-create by @handle rather than by conversation id, because
// the client asking "let me talk to @bob" doesn't know or care whether a thread
// already exists — and if it guessed, two taps could create two threads.
export const CreateConversationSchema = z.object({ handle: HandleSchema });

export const MessageSchema = z.object({
  id: z.uuidv7(),
  conversationId: z.uuidv7(),
  senderUserId: z.uuidv7(),
  // Reuses the harness's SENDER_KINDS. v1 writes only 'human'; 'agent' is what a
  // mediated turn will be written as, and exists now so the column doesn't need a
  // migration when it arrives.
  senderKind: z.enum(SENDER_KINDS),
  content: z.string(),
  replyToId: z.uuid().nullish(),
  // Present on assignment notices. Older APIs and ordinary messages may omit it.
  taskId: z.uuidv7().nullish(),
  commentId: z.uuidv7().nullish(),
  lucidInvocation: LucidInvocationSchema.optional(),
  createdAt: z.coerce.date(),
});

// Sending a message. Trimmed before the length check so whitespace can't be used to
// clear the min, and rejected if empty — an empty bubble is never intentional.
export const CreateMessageSchema = z.object({
  invokeLucid: z.boolean().optional(),
  invocationTimeZone: RecurrenceTimeZoneSchema.optional(),
  joinedVersion: z.number().int().positive().optional(),
  replyToId: z.uuid().nullish(),
  content: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, { message: 'Message cannot be empty' })
    .refine((s) => s.length <= MESSAGE_MAX_LENGTH, {
      message: `Message cannot exceed ${MESSAGE_MAX_LENGTH} characters`,
    }),
});

// A message with its author resolved, which is what the thread screen renders. The
// handle is joined server-side rather than looked up per-bubble by the client.
export const MessageWithAuthorSchema = MessageSchema.extend({
  authorHandle: z.string().nullable(),
  authorName: z.string(),
  authorAvatarUrl: z.string().nullable(),
});

// One row in the conversation list: the other participant plus a last-message preview.
// `lastMessage` is nullable because a find-or-create can hand back an empty thread —
// you opened a DM and haven't said anything yet.
export const ConversationSummarySchema = z.object({
  id: z.uuidv7(),
  // The list endpoint omits the conversation date; message dates remain required.
  createdAt: z.coerce.date().optional(),
  otherUser: z.object({
    id: z.uuidv7(),
    handle: z.string().nullable(),
    name: z.string(),
    avatarUrl: z.string().nullable(),
  }),
  lastMessage: z
    .object({
      content: z.string(),
      senderUserId: z.uuidv7(),
      senderKind: z.enum(SENDER_KINDS),
      createdAt: z.coerce.date(),
    })
    .nullable(),
  // Messages in this thread the caller hasn't read — a count of their own unread
  // receipts, so it's inherently per-viewer rather than a property of the thread.
  unreadCount: z.number().int().nonnegative(),
});

export const GROUP_CHAT_LIMIT = 12;
const GroupChatInviteesSchema = z.array(z.uuidv7()).min(1).max(GROUP_CHAT_LIMIT - 1)
  .refine(ids => new Set(ids).size === ids.length, 'Choose each person once.');

export const CreateGroupChatSchema = z.object({
  id: z.uuidv7(),
  title: z.string().trim().max(120),
  memberIds: GroupChatInviteesSchema.refine(ids => ids.length >= 2, 'Choose at least two people.'),
}).strict();

export const AddGroupChatMembersSchema = z.object({ memberIds: GroupChatInviteesSchema }).strict();

export const GroupConversationSummarySchema = ConversationSummarySchema.omit({ otherUser: true }).extend({
  kind: z.literal('group'),
  title: z.string().min(1),
  members: z.array(ConversationSummarySchema.shape.otherUser),
  joinedVersion: z.number().int().positive(),
  canMessage: z.boolean(),
});
export const HumanConversationSummarySchema = z.union([GroupConversationSummarySchema, ConversationSummarySchema.extend({ kind: z.literal('dm').optional() })]);
export type HumanConversationSummary = z.infer<typeof HumanConversationSummarySchema>;
export type GroupConversationSummary = z.infer<typeof GroupConversationSummarySchema>;
