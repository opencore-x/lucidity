import {
  lucidFollowups,
  lucidInvocations,
  comments,
  messages,
  users,
  eq,
  and,
  sql,
} from '@lucidity/db';
import {
  LucidFollowupSchema,
  LucidSourceSchema,
  type LucidSource,
  type SaveLucidFollowup,
} from '@lucidity/shared';
import {
  followupIntent,
  followupReference,
  followupTime,
  followupInstant,
  type FollowupReference,
} from '@lucidity/decisions';
import { db } from './db.js';
import {
  contextHash,
  invocationContext,
  invocationSource,
  type InvocationRow,
} from './lucidInvocations.js';
import { assertSocialContact } from './messagingSafety.js';
import { createError, isAppError } from './errors.js';

export type FollowupRow = typeof lucidFollowups.$inferSelect;
const unavailable = () =>
  createError(
    'FOLLOWUP_UNAVAILABLE',
    'The source changed or is no longer available. Create a new reminder from an accessible message.',
    409,
  );
const detailNeeded =
  'Choose a source, exact time and any condition to finish this private reminder.';
const scheduledDetail = 'Scheduled privately. Only you receive this reminder.';
export const sourceId = (source: LucidSource) =>
  source.kind === 'comment' ? source.commentId : source.messageId;

/** Never accept another task, another conversation, or context added after the request. */
export async function followupSource(run: InvocationRow, source: LucidSource) {
  const own = invocationSource(run);
  if (source.kind !== own.kind || sourceId(source) > sourceId(own))
    throw unavailable();
  if (source.kind === 'comment') {
    if (source.taskId !== run.taskId) throw unavailable();
    const [row] = await db
      .select({ item: comments, name: users.name, handle: users.handle })
      .from(comments)
      .innerJoin(users, eq(users.id, comments.userId))
      .where(
        and(
          eq(comments.id, source.commentId),
          eq(comments.taskId, source.taskId),
        ),
      );
    if (!row) throw unavailable();
    if (row.item.userId !== run.userId)
      await assertSocialContact(run.userId, row.item.userId);
    return {
      source,
      userId: row.item.userId,
      name: row.name,
      handle: row.handle,
      content: row.item.content.slice(0, 4000),
      revision: contextHash([row.item.content, row.item.updatedAt]),
      replyToId: row.item.replyToId,
    };
  }
  if (source.conversationId !== run.conversationId) throw unavailable();
  const [row] = await db
    .select({ item: messages, name: users.name, handle: users.handle })
    .from(messages)
    .innerJoin(users, eq(users.id, messages.senderUserId))
    .where(
      and(
        eq(messages.id, source.messageId),
        eq(messages.conversationId, source.conversationId),
      ),
    );
  if (!row || row.item.taskId || row.item.commentId) throw unavailable();
  if (row.item.senderUserId !== run.userId)
    await assertSocialContact(run.userId, row.item.senderUserId, true);
  return {
    source,
    userId: row.item.senderUserId,
    name: row.name,
    handle: row.handle,
    content: row.item.content.slice(0, 4000),
    revision: contextHash([row.item.content, row.item.createdAt]),
    replyToId: row.item.replyToId,
  };
}

export async function followupReferences(run: InvocationRow) {
  const context = await invocationContext(run);
  const own = await followupSource(run, invocationSource(run));
  const sources = context.discussion.map((item) =>
    run.commentId
      ? { kind: 'comment' as const, taskId: run.taskId!, commentId: item.id }
      : {
          kind: 'message' as const,
          conversationId: run.conversationId!,
          messageId: item.id,
        },
  );
  if (
    own.replyToId &&
    !sources.some((source) => sourceId(source) === own.replyToId)
  )
    sources.push(
      run.commentId
        ? { kind: 'comment', taskId: run.taskId!, commentId: own.replyToId }
        : {
            kind: 'message',
            conversationId: run.conversationId!,
            messageId: own.replyToId,
          },
    );
  const history: Awaited<ReturnType<typeof followupSource>>[] = [];
  for (const source of sources) {
    try {
      history.push(await followupSource(run, source));
    } catch (error) {
      if (!isAppError(error) || ![403, 404, 409].includes(error.statusCode))
        throw error;
    }
  }
  history.sort((a, b) => sourceId(a.source).localeCompare(sourceId(b.source)));
  return { context, own, history };
}

/** Runs in the source creation transaction. No provider, public reply, or outbound follow-up. */
export async function prepareFollowup(run: InvocationRow, timeZone?: string) {
  const context = await invocationContext(run);
  const kind = followupIntent(context.instruction);
  if (!kind) return null;
  const { own, history } = await followupReferences(run);
  let reference: FollowupReference | null = followupReference(
    context.instruction,
    own,
    history,
  );
  if (own.replyToId && /\b(?:this|that)\b/i.test(context.instruction))
    reference =
      history.find((item) => sourceId(item.source) === own.replyToId) ?? null;
  const target = reference ? await followupSource(run, reference.source) : null;
  const at = followupTime(
    context.instruction,
    run.createdAt.toISOString(),
    timeZone,
  );
  // Conditional prose must be confirmed in private controls, never silently made unconditional.
  const conditional =
    /\b(?:if|unless|until|hasn['’]?t|haven['’]?t|has not|have not)\b/i.test(
      context.instruction,
    );
  const scheduled =
    kind === 'reminder' &&
    target &&
    at &&
    new Date(at).getTime() > Date.now() &&
    !conditional;
  await db
    .insert(lucidFollowups)
    .values({
      id: run.id,
      userId: run.userId,
      kind,
      source: target?.source ?? null,
      sourceRevision: target?.revision ?? null,
      text: kind === 'draft' ? null : context.instruction.slice(0, 4000),
      condition: conditional ? null : { kind: 'none' },
      scheduledAt: at ? new Date(at) : null,
      timeZone: timeZone ?? null,
      state: scheduled ? 'scheduled' : 'needs_details',
      detail: scheduled
        ? scheduledDetail
        : kind === 'draft'
          ? 'Write your private draft and choose when to review it. Nothing will be sent automatically.'
          : detailNeeded,
    })
    .onConflictDoNothing();
  const [updated] = await db
    .update(lucidInvocations)
    .set({
      hasFollowup: true,
      status: 'completed',
      detail:
        'Private follow-up controls are available to the person who asked.',
      updatedAt: new Date(),
    })
    .where(eq(lucidInvocations.id, run.id))
    .returning();
  return updated!;
}

export async function ownedFollowup(id: string, userId: string) {
  const [row] = await db
    .select()
    .from(lucidFollowups)
    .where(and(eq(lucidFollowups.id, id), eq(lucidFollowups.userId, userId)));
  if (!row) throw createError('NOT_FOUND', 'Follow-up not found', 404);
  return row;
}
export async function followupRun(row: FollowupRow) {
  const [run] = await db
    .select()
    .from(lucidInvocations)
    .where(eq(lucidInvocations.id, row.id));
  if (!run || run.userId !== row.userId) throw unavailable();
  await invocationContext(run);
  return run;
}
export function publicFollowup(row: FollowupRow, accessible = true) {
  return LucidFollowupSchema.parse({
    ...row,
    invokerId: row.userId,
    source: accessible ? row.source : null,
    text: accessible ? row.text : null,
    condition: accessible ? row.condition : null,
    state:
      accessible || ['cancelled', 'resolved'].includes(row.state)
        ? row.state
        : 'unavailable',
    detail:
      accessible || ['cancelled', 'resolved'].includes(row.state)
        ? row.detail
        : unavailable().message,
    scheduledAt: row.scheduledAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}
export async function readFollowup(row: FollowupRow, includeReferences = true) {
  try {
    const run = await followupRun(row);
    if (row.source) {
      const target = await followupSource(
        run,
        LucidSourceSchema.parse(row.source),
      );
      if (row.sourceRevision !== target.revision) throw unavailable();
    }
    const references = includeReferences ? await followupReferences(run) : null;
    return {
      followup: publicFollowup(row),
      references: (references
        ? [...references.history, references.own]
        : []
      ).map(({ revision: _revision, replyToId: _reply, ...item }) => item),
      deliveryEnabled: process.env.REMINDER_PUSH_ENABLED === 'true',
    };
  } catch (error) {
    if (!isAppError(error) || ![403, 404, 409].includes(error.statusCode))
      throw error;
    return {
      followup: publicFollowup(row, false),
      references: [],
      deliveryEnabled: process.env.REMINDER_PUSH_ENABLED === 'true',
    };
  }
}

export function checkFollowupCommand(
  row: FollowupRow,
  command: { commandId: string; revision: number },
) {
  if (row.lastCommandId === command.commandId) {
    if (row.lastCommandHash !== contextHash(command))
      throw createError(
        'COMMAND_USED',
        'This command ID was already used.',
        409,
      );
    return true;
  }
  if (row.revision !== command.revision)
    throw createError(
      'FOLLOWUP_CHANGED',
      'This reminder changed on another device. Reload it before saving.',
      409,
    );
  return false;
}
export async function saveFollowup(row: FollowupRow, input: SaveLucidFollowup) {
  if (checkFollowupCommand(row, input)) return row;
  const run = await followupRun(row);
  const target = await followupSource(run, input.source);
  const at = followupInstant(input.localDate, input.localTime, input.timeZone);
  if (!at || new Date(at).getTime() <= Date.now())
    throw createError(
      'INVALID_TIME',
      'Choose a future, unambiguous local time. This time may be skipped or repeated by daylight saving.',
      400,
    );
  if (
    input.condition.kind === 'task_completed' &&
    (input.source.kind !== 'comment' ||
      input.condition.taskId !== input.source.taskId)
  )
    throw createError(
      'INVALID_CONDITION',
      'Choose the source task for this condition.',
      400,
    );
  if (input.condition.kind === 'reply') {
    const { own, history } = await followupReferences(run);
    const expected = input.condition.userId;
    if (![own, ...history].some((item) => item.userId === expected))
      throw createError(
        'INVALID_CONDITION',
        'Choose a person from this discussion.',
        400,
      );
    if (expected !== run.userId)
      await assertSocialContact(
        run.userId,
        expected,
        input.source.kind === 'message',
      );
  }
  const [saved] = await db
    .update(lucidFollowups)
    .set({
      source: input.source,
      sourceRevision: target.revision,
      kind: input.kind,
      text: input.text,
      condition: input.condition,
      scheduledAt: new Date(at),
      timeZone: input.timeZone,
      state: 'scheduled',
      detail: scheduledDetail,
      resolvedBy: null,
      revision: row.revision + 1,
      lastCommandId: input.commandId,
      lastCommandHash: contextHash(input),
      updatedAt: new Date(),
    })
    .where(eq(lucidFollowups.id, row.id))
    .returning();
  return saved!;
}

