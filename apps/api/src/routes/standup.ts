import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import { db } from '../lib/db.js';
import {
  conversations,
  conversationParticipants,
  messages,
  organizationMembers,
  projects,
  tasks,
  users,
  eq,
  and,
  desc,
  gte,
  inArray,
  isNull,
  sql,
} from '@lucidity/db';
import { getCurrentUser } from '../lib/auth.js';
import { assertOrgRole } from '../lib/authz.js';
import { badRequestError } from '../lib/errors.js';

const router = new Hono();

const STANDUP_TITLE = 'Standup';

/**
 * The org's standup thread, made on first use.
 *
 * One thread per org rather than one per day. A day-per-thread is easier to
 * summarise later and worse to live in: you lose "what did we say last Tuesday"
 * to a list of empty rooms, and a phone is a bad place to navigate a room list.
 * Continuous, with the client drawing date separators.
 *
 * Membership is derived on read rather than managed: everyone in the org who
 * isn't a guest. "Invited based on the projects" was the original shape, but at
 * Neucleosoft's size the project graph and the org are nearly the same set, and a
 * membership you have to maintain is one that goes stale and quietly excludes
 * someone.
 */
async function standupThread(organizationId: string) {
  const [existing] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.organizationId, organizationId),
        eq(conversations.kind, 'standup'),
      ),
    );
  if (existing) return existing;

  const [created] = await db
    .insert(conversations)
    .values({
      id: uuidv7(),
      kind: 'standup',
      title: STANDUP_TITLE,
      organizationId,
    })
    .returning();
  return created!;
}

/** Everyone the thread should contain right now: the org, minus its guests. */
async function standupMemberIds(organizationId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: organizationMembers.userId, role: organizationMembers.role })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        isNull(organizationMembers.suspendedAt),
      ),
    );
  return rows.filter((r) => r.role !== 'guest').map((r) => r.userId);
}

/**
 * Bring the participant rows in line with who's in the org.
 *
 * Additive only. Someone who has left the org stops being able to reach the
 * thread — that's the membership check on every route below — but their rows stay,
 * so what they wrote keeps its author instead of turning into a ghost.
 */
async function syncParticipants(conversationId: string, memberIds: string[]) {
  if (memberIds.length === 0) return;
  const existing = await db
    .select({ userId: conversationParticipants.userId })
    .from(conversationParticipants)
    .where(eq(conversationParticipants.conversationId, conversationId));
  const have = new Set(existing.map((e) => e.userId));
  const missing = memberIds.filter((id) => !have.has(id));
  if (missing.length === 0) return;
  await db.insert(conversationParticipants).values(
    missing.map((userId) => ({ id: uuidv7(), conversationId, userId })),
  );
}

/** GET /api/standup?organizationId=… — the thread and its recent messages. */
router.get('/', async (c) => {
  const user = await getCurrentUser(c);
  const organizationId = c.req.query('organizationId');
  if (!organizationId) throw badRequestError('organizationId is required');

  await assertOrgRole(user.id, organizationId, 'member');

  const thread = await standupThread(organizationId);
  await syncParticipants(thread.id, await standupMemberIds(organizationId));

  const before = c.req.query('before');
  const rows = await db
    .select({
      message: messages,
      authorName: users.name,
      authorHandle: users.handle,
      authorAvatar: users.avatarUrl,
    })
    .from(messages)
    .innerJoin(users, eq(users.id, messages.senderUserId))
    .where(
      before
        ? and(eq(messages.conversationId, thread.id), sql`${messages.id} < ${before}`)
        : eq(messages.conversationId, thread.id),
    )
    .orderBy(desc(messages.id))
    .limit(50);

  return c.json({
    conversationId: thread.id,
    // Oldest-first for rendering; the query is newest-first so the LIMIT takes the
    // right end.
    messages: rows.reverse().map((r) => ({
      ...r.message,
      authorName: r.authorName,
      authorHandle: r.authorHandle,
      authorAvatarUrl: r.authorAvatar,
    })),
  });
});

/** POST /api/standup — post your update. */
router.post('/', async (c) => {
  const user = await getCurrentUser(c);
  const body = await c.req.json().catch(() => ({}));
  const organizationId = body?.organizationId;
  const content = typeof body?.content === 'string' ? body.content.trim() : '';
  if (!organizationId) throw badRequestError('organizationId is required');
  if (!content) throw badRequestError('An update needs something in it');

  await assertOrgRole(user.id, organizationId, 'member');

  const thread = await standupThread(organizationId);
  await syncParticipants(thread.id, await standupMemberIds(organizationId));

  const [created] = await db
    .insert(messages)
    .values({
      id: uuidv7(),
      conversationId: thread.id,
      senderUserId: user.id,
      // Always 'human'. Lucid drafts what goes here and never posts it — the
      // person tapping send is the author, and the row says so.
      senderKind: 'human',
      content,
    })
    .returning();

  return c.json(
    {
      ...created!,
      authorName: user.name,
      authorHandle: user.handle,
      authorAvatarUrl: user.avatarUrl,
    },
    201,
  );
});

/**
 * GET /api/standup/draft?organizationId=… — what you actually did, as raw
 * material for an update.
 *
 * Deliberately NOT prose. This returns the facts — what you finished, what you're
 * on, what's overdue — and the client or Lucid turns them into a sentence you then
 * edit and send. Generating the final text server-side would mean the thing you
 * post was written by something that can't be corrected in the moment.
 *
 * Only ever your own work. A standup draft assembled from someone else's tasks
 * would be a surveillance feature wearing a productivity hat.
 */
router.get('/draft', async (c) => {
  const user = await getCurrentUser(c);
  const organizationId = c.req.query('organizationId');
  if (!organizationId) throw badRequestError('organizationId is required');

  await assertOrgRole(user.id, organizationId, 'member');

  const orgProjects = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.organizationId, organizationId));
  const projectIds = orgProjects.map((p) => p.id);
  if (projectIds.length === 0) {
    return c.json({ finished: [], inProgress: [], overdue: [] });
  }

  const since = new Date(Date.now() - 24 * 3600_000);
  const mine = and(
    inArray(tasks.projectId, projectIds),
    eq(tasks.assigneeId, user.id),
  )!;

  const finished = await db
    .select({ id: tasks.id, title: tasks.title, taskNumber: tasks.taskNumber })
    .from(tasks)
    .where(and(mine, eq(tasks.status, 'completed'), gte(tasks.completedAt, since))!)
    .limit(10);

  const inProgress = await db
    .select({ id: tasks.id, title: tasks.title, taskNumber: tasks.taskNumber })
    .from(tasks)
    .where(and(mine, eq(tasks.status, 'in_progress'))!)
    .limit(10);

  const overdue = await db
    .select({ id: tasks.id, title: tasks.title, taskNumber: tasks.taskNumber })
    .from(tasks)
    .where(
      and(
        mine,
        inArray(tasks.status, ['pending', 'in_progress', 'blocked']),
        sql`${tasks.dueDate} < now()`,
      )!,
    )
    .limit(10);

  return c.json({ finished, inProgress, overdue });
});

export default router;
