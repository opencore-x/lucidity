import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import { db } from '../lib/db.js';
import {
  conversations,
  conversationParticipants,
  standupProjects,
  messages,
  projectMembers,
  projects,
  tasks,
  users,
  eq,
  and,
  desc,
  gte,
  inArray,
  sql,
} from '@lucidity/db';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds, assertOrgRole, orgRoleFor, removedFromOrg } from '../lib/authz.js';
import { badRequestError, forbiddenError, notFoundError } from '../lib/errors.js';

const router = new Hono();

/**
 * Who belongs in a standup: everyone with a stake in its projects.
 *
 * Seeded from the projects rather than typed in, because that grouping already
 * exists and is already maintained — nobody has to keep a second list of who is on
 * what. Explicit participant ROWS rather than a derived set, though, because org
 * membership grants access to every org project: derive purely from access and
 * every team standup silently becomes company-wide again, which is the thing that
 * makes people mute it.
 *
 * The seed is the project's owner, its explicit members, and anyone currently
 * holding a task in it. That last one is what catches the person who was pulled
 * onto the job without anybody updating a list. All three outlive access, so only
 * those who can still read one of the projects are kept.
 */
async function seedMembers(projectIds: string[]): Promise<string[]> {
  if (projectIds.length === 0) return [];

  const owners = await db
    .select({ userId: projects.userId })
    .from(projects)
    .where(inArray(projects.id, projectIds));

  const members = await db
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(inArray(projectMembers.projectId, projectIds));

  const assignees = await db
    .select({ userId: tasks.assigneeId })
    .from(tasks)
    .where(and(sql`${tasks.deletedAt} IS NULL`, inArray(tasks.projectId, projectIds), sql`${tasks.assigneeId} is not null`)!);

  const named = new Set([
    ...owners.map((o) => o.userId),
    ...members.map((m) => m.userId),
    ...assignees.map((a) => a.userId!).filter(Boolean),
  ]);
  const seed: string[] = [];
  for (const userId of named) {
    if ((await readableAmong(userId, projectIds)).length > 0) seed.push(userId);
  }
  return seed;
}

async function readableAmong(userId: string, projectIds: string[]): Promise<string[]> {
  const readable = new Set(await accessibleProjectIds(userId));
  return projectIds.filter((id) => readable.has(id));
}

async function addParticipants(conversationId: string, userIds: string[]) {
  // Deduplicate the INPUT as well as against what's already there. The person
  // starting a standup is usually also seeded from the project, and (conversation,
  // user) is unique — so the insert failed on the one path that always happens.
  const wanted = [...new Set(userIds)];
  if (wanted.length === 0) return;
  const existing = await db
    .select({ userId: conversationParticipants.userId })
    .from(conversationParticipants)
    .where(eq(conversationParticipants.conversationId, conversationId));
  const have = new Set(existing.map((e) => e.userId));
  const missing = wanted.filter((id) => !have.has(id));
  if (missing.length === 0) return;
  await db
    .insert(conversationParticipants)
    .values(missing.map((userId) => ({ id: uuidv7(), conversationId, userId })));
}

/**
 * The standup, if it's one, this person is in it and they still belong. The
 * participant row stays after someone is removed, so it cannot decide that alone.
 */
async function loadStandup(conversationId: string, userId: string) {
  const [thread] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.kind, 'standup')));
  if (!thread) throw notFoundError('Standup not found');

  const [participant] = await db
    .select({ id: conversationParticipants.id })
    .from(conversationParticipants)
    .where(
      and(
        eq(conversationParticipants.conversationId, conversationId),
        eq(conversationParticipants.userId, userId),
      ),
    );
  // 404 rather than 403: someone not in a team's standup has no business knowing
  // it exists, which is the whole reason these are per-team.
  if (!participant) throw notFoundError('Standup not found');

  if (thread.organizationId && !(await orgRoleFor(userId, thread.organizationId))) {
    // Someone outside the organization stays only while they hold one of its projects.
    if (
      (await removedFromOrg(userId, thread.organizationId)) ||
      (await readableAmong(userId, await standupProjectIds(thread.id))).length === 0
    ) {
      throw notFoundError('Standup not found');
    }
  }

  return thread;
}

async function standupProjectIds(conversationId: string): Promise<string[]> {
  const links = await db
    .select({ projectId: standupProjects.projectId })
    .from(standupProjects)
    .where(eq(standupProjects.conversationId, conversationId));
  return links.map((l) => l.projectId);
}

/** GET /api/standup?organizationId=… — the standups you're in, at this org. */
router.get('/', async (c) => {
  const user = await getCurrentUser(c);
  const organizationId = c.req.query('organizationId');
  if (!organizationId) throw badRequestError('organizationId is required');

  await assertOrgRole(user.id, organizationId, 'member');

  const rows = await db
    .select({ conversation: conversations })
    .from(conversations)
    .innerJoin(
      conversationParticipants,
      eq(conversationParticipants.conversationId, conversations.id),
    )
    .where(
      and(
        eq(conversations.organizationId, organizationId),
        eq(conversations.kind, 'standup'),
        eq(conversationParticipants.userId, user.id),
      ),
    )
    .orderBy(desc(conversations.id));

  const ids = rows.map((r) => r.conversation.id);
  if (ids.length === 0) return c.json([]);

  // Which projects each one covers, and how many people are in it — enough for a
  // list row to say what a standup is without opening it.
  const links = await db
    .select({
      conversationId: standupProjects.conversationId,
      projectId: projects.id,
      projectName: projects.name,
    })
    .from(standupProjects)
    .innerJoin(projects, eq(projects.id, standupProjects.projectId))
    .where(inArray(standupProjects.conversationId, ids));

  const counts = await db
    .select({
      conversationId: conversationParticipants.conversationId,
      n: sql<number>`count(*)::int`,
    })
    .from(conversationParticipants)
    .where(inArray(conversationParticipants.conversationId, ids))
    .groupBy(conversationParticipants.conversationId);
  const countBy = new Map(counts.map((c2) => [c2.conversationId, c2.n]));

  return c.json(
    rows.map((r) => ({
      id: r.conversation.id,
      title: r.conversation.title,
      organizationId: r.conversation.organizationId,
      projects: links
        .filter((l) => l.conversationId === r.conversation.id)
        .map((l) => ({ id: l.projectId, name: l.projectName })),
      memberCount: countBy.get(r.conversation.id) ?? 0,
    })),
  );
});

/**
 * POST /api/standup — start one for a team.
 *
 * Admins only. A standup is a place people are expected to show up to, and
 * anybody being able to conjure one is how you get five overlapping threads and
 * nobody sure which is the real one.
 */
router.post('/', async (c) => {
  const user = await getCurrentUser(c);
  const body = await c.req.json().catch(() => ({}));
  const organizationId = body?.organizationId;
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const projectIds: string[] = Array.isArray(body?.projectIds) ? body.projectIds : [];

  if (!organizationId) throw badRequestError('organizationId is required');
  if (!title) throw badRequestError('A standup needs a name');
  if (projectIds.length === 0) {
    throw badRequestError('A standup covers at least one project — that is who is in it');
  }

  await assertOrgRole(user.id, organizationId, 'admin');

  // Every project has to be this org's, or a standup becomes a way to pull someone
  // else's project members into a thread they never joined.
  const owned = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(inArray(projects.id, projectIds), eq(projects.organizationId, organizationId))!);
  if (owned.length !== projectIds.length) {
    throw badRequestError('Those projects are not all in this organization');
  }

  const [thread] = await db
    .insert(conversations)
    .values({ id: uuidv7(), kind: 'standup', title, organizationId })
    .returning();

  await db
    .insert(standupProjects)
    .values(projectIds.map((projectId) => ({ id: uuidv7(), conversationId: thread!.id, projectId })));

  // The person starting it is in it, whether or not they hold a task there.
  await addParticipants(thread!.id, [...(await seedMembers(projectIds)), user.id]);

  return c.json({ id: thread!.id, title: thread!.title, organizationId }, 201);
});

/** GET /api/standup/:id — one thread and its recent messages. */
router.get('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const thread = await loadStandup(c.req.param('id'), user.id);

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
    id: thread.id,
    title: thread.title,
    organizationId: thread.organizationId,
    // Oldest-first for rendering; the query is newest-first so LIMIT takes the
    // right end of the thread.
    messages: rows.reverse().map((r) => ({
      ...r.message,
      authorName: r.authorName,
      authorHandle: r.authorHandle,
      authorAvatarUrl: r.authorAvatar,
    })),
  });
});

/** POST /api/standup/:id/messages — post your update. */
router.post('/:id/messages', async (c) => {
  const user = await getCurrentUser(c);
  const thread = await loadStandup(c.req.param('id'), user.id);

  const body = await c.req.json().catch(() => ({}));
  const content = typeof body?.content === 'string' ? body.content.trim() : '';
  if (!content) throw badRequestError('An update needs something in it');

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
 * GET /api/standup/:id/draft — what you actually did, as raw material.
 *
 * Deliberately NOT prose. This returns the facts — what you finished, what you're
 * on, what's overdue — and Lucid turns them into a sentence you edit and send.
 * Generating the final text server-side would mean the thing you post was written
 * by something you can't correct in the moment.
 *
 * Scoped to this standup's projects, so the update you're drafting is about the
 * work this thread is for rather than everything you touched anywhere.
 *
 * Only ever your own work. Assembled from someone else's tasks it would be a
 * surveillance feature wearing a productivity hat.
 */
router.get('/:id/draft', async (c) => {
  const user = await getCurrentUser(c);
  const thread = await loadStandup(c.req.param('id'), user.id);

  const projectIds = await readableAmong(user.id, await standupProjectIds(thread.id));
  if (projectIds.length === 0) return c.json({ finished: [], inProgress: [], overdue: [] });

  const since = new Date(Date.now() - 24 * 3600_000);
  const mine = and(sql`${tasks.deletedAt} IS NULL`, inArray(tasks.projectId, projectIds), eq(tasks.assigneeId, user.id))!;

  const pick = { id: tasks.id, title: tasks.title, taskNumber: tasks.taskNumber };

  const finished = await db
    .select(pick)
    .from(tasks)
    .where(and(mine, eq(tasks.status, 'completed'), gte(tasks.completedAt, since))!)
    .limit(10);

  const inProgress = await db
    .select(pick)
    .from(tasks)
    .where(and(mine, eq(tasks.status, 'in_progress'))!)
    .limit(10);

  const overdue = await db
    .select(pick)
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

/**
 * POST /api/standup/:id/sync — pull in anyone who has joined the work since.
 *
 * Membership is seeded, not live, so someone assigned a task last week is not in
 * the thread yet. Additive only: a person who moved off the project keeps their
 * rows, so what they wrote keeps its author instead of becoming a ghost.
 */
router.post('/:id/sync', async (c) => {
  const user = await getCurrentUser(c);
  const thread = await loadStandup(c.req.param('id'), user.id);
  if (!thread.organizationId) throw forbiddenError('That standup has no organization');
  await assertOrgRole(user.id, thread.organizationId, 'admin');

  const projectIds = await standupProjectIds(thread.id);

  const before = await db
    .select({ userId: conversationParticipants.userId })
    .from(conversationParticipants)
    .where(eq(conversationParticipants.conversationId, thread.id));

  await addParticipants(thread.id, await seedMembers(projectIds));

  const after = await db
    .select({ userId: conversationParticipants.userId })
    .from(conversationParticipants)
    .where(eq(conversationParticipants.conversationId, thread.id));

  return c.json({ added: after.length - before.length, members: after.length });
});

export default router;
