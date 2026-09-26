import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../lib/db.js';
import {
  tasks,
  taskIdentifiers,
  projects,
  comments,
  organizations,
  organizationMembers,
  eq,
  and,
  inArray,
  isNull,
  sql,
} from '@lucidity/db';
import { getCurrentUser } from '../lib/auth.js';
import { taskIdentifier } from '@lucidity/shared';
import { withAssignees } from '../lib/assignees.js';
import { withSubtaskCounts } from '../lib/subtaskCounts.js';
import {
  accessibleProjectIds,
  assertTaskAccess,
  taskAccessCondition,
  taskAccessSql,
} from '../lib/authz.js';
import { startOfDay, endOfDay, startOfWeek, endOfWeek } from 'date-fns';

const taskQueryRouter = new Hono();

/**
 * GET /api/tasks/by-identifier/:identifier — resolve PROC-142 (or OPEN-11) to a task.
 *
 * The other half of the tombstone. Moving a task allocates a fresh number in the
 * destination and records the old identifier, so someone who wrote OPEN-11 in a
 * commit message six months ago should land on the task rather than a 404 — and
 * the response says which name they used, so a client can redirect to the current
 * one rather than pretending the old URL is still the address.
 *
 * Current identifiers win over retired ones. A retired key stays reserved forever
 * (see reserveProjectKey), so the two can't collide — but if a project were ever
 * renamed back onto its own old key, the live task is the one you meant.
 */
taskQueryRouter.get('/by-identifier/:identifier', async (c) => {
  const user = await getCurrentUser(c);
  const raw = c.req.param('identifier').trim().toUpperCase();

  const match = /^([A-Z][A-Z0-9]{1,5})-(\d+)$/.exec(raw);
  if (!match) return c.json({ error: 'Not a task identifier', code: 'BAD_IDENTIFIER' }, 400);
  const [, key, numberText] = match;
  const taskNumber = Number(numberText);
  if (!Number.isSafeInteger(taskNumber) || taskNumber < 1) return c.json({ error: 'Invalid task number' }, 400);

  const ids = await accessibleProjectIds(user.id, 'read');
  if (ids.length === 0) return c.json({ error: 'Task not found' }, 404);

  const sourceProject = c.req.query('project_id');
  if (sourceProject && !z.uuid().safeParse(sourceProject).success) {
    return c.json({ error: 'Invalid source project' }, 400);
  }
  // Resolve the source namespace separately from the task's current project.
  const sourceProjects = await db.select({ id: projects.id }).from(projects).where(and(
    inArray(projects.id, ids), sourceProject ? eq(projects.id, sourceProject) : undefined,
    sql`(upper(${projects.key}) = ${key} or ${projects.previousKeys} ? ${key})`,
  ));
  const sourceIds = sourceProjects.map((project) => project.id);
  const candidates = sourceIds.length ? await db.select({ task: tasks }).from(taskIdentifiers)
    .innerJoin(tasks, eq(tasks.id, taskIdentifiers.taskId)).where(and(
      inArray(taskIdentifiers.projectId, sourceIds), eq(taskIdentifiers.taskNumber, taskNumber),
      taskAccessCondition(user.id, ids),
    )) : [];
  // Pre-migration moves recorded only a string, without its source project. Keep
  // unscoped legacy links usable, but never guess the namespace for a scoped link.
  const legacy = !sourceProject ? await db.select({ task: tasks }).from(tasks).where(and(
    taskAccessCondition(user.id, ids),
    sql`${tasks.previousIdentifiers} @> ${JSON.stringify([raw])}::jsonb`,
  )) : [];
  const matches = [...new Map([...candidates, ...legacy].map(({ task }) => [task.id, task])).values()];
  if (matches.length > 1) return c.json({
    error: 'This identifier exists in more than one project. Include project_id to select its source project.',
    code: 'AMBIGUOUS_IDENTIFIER',
  }, 409);
  const task = matches[0];
  if (!task) return c.json({ error: 'Task not found' }, 404);
  const [currentProject] = task.projectId
    ? await db.select({ key: projects.key }).from(projects).where(eq(projects.id, task.projectId)) : [];
  const identifier = taskIdentifier(currentProject?.key, task.taskNumber);
  const [withPerson] = await withAssignees([task]);
  return c.json({ task: withPerson ?? task, identifier, matchedOn: raw, redirected: identifier !== raw });
});

// GET /api/tasks/today — Non-completed root tasks due today or overdue
taskQueryRouter.get('/today', async (c) => {
  const user = await getCurrentUser(c);
  const now = new Date();
  const todayEnd = endOfDay(now);

  const accessibleIds = await accessibleProjectIds(user.id, 'read');

  const result = await db
    .select()
    .from(tasks)
    .where(
      and(
        taskAccessCondition(user.id, accessibleIds),
        isNull(tasks.parentTaskId),
        sql`${tasks.status} != 'completed'`,
        sql`${tasks.dueDate} <= ${todayEnd}`,
      ),
    )
    .orderBy(sql`${tasks.dueDate} ASC NULLS LAST`);

  return c.json(
    await withSubtaskCounts(await withAssignees(result), user.id, accessibleIds),
  );
});

// GET /api/tasks/week — Non-completed root tasks due this week (Mon–Sun)
taskQueryRouter.get('/week', async (c) => {
  const user = await getCurrentUser(c);
  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });

  const accessibleIds = await accessibleProjectIds(user.id, 'read');

  const result = await db
    .select()
    .from(tasks)
    .where(
      and(
        taskAccessCondition(user.id, accessibleIds),
        isNull(tasks.parentTaskId),
        sql`${tasks.status} != 'completed'`,
        sql`${tasks.dueDate} >= ${weekStart}`,
        sql`${tasks.dueDate} <= ${weekEnd}`,
      ),
    )
    .orderBy(sql`${tasks.dueDate} ASC NULLS LAST`);

  return c.json(
    await withSubtaskCounts(await withAssignees(result), user.id, accessibleIds),
  );
});

// GET /api/tasks/counts-by-project — root-task totals per project (null = the Inbox).
// An aggregate because the Projects and Tasks screens want a couple of numbers per tile and
// were loading every task in the database to work them out.
taskQueryRouter.get('/counts-by-project', async (c) => {
  const user = await getCurrentUser(c);
  const accessibleIds = await accessibleProjectIds(user.id, 'read');

  const rows = await db
    .select({
      projectId: tasks.projectId,
      total: sql<number>`count(*)`,
      completed: sql<number>`count(*) filter (where ${tasks.status} = 'completed')`,
    })
    .from(tasks)
    .where(and(taskAccessCondition(user.id, accessibleIds), isNull(tasks.parentTaskId)))
    .groupBy(tasks.projectId);

  return c.json(
    rows.map((r) => ({
      projectId: r.projectId,
      total: Number(r.total),
      completed: Number(r.completed),
    })),
  );
});

// GET /api/tasks/stats — Aggregate task counts by status
taskQueryRouter.get('/stats', async (c) => {
  const user = await getCurrentUser(c);
  const projectId = c.req.query('project_id');

  const accessibleIds = await accessibleProjectIds(user.id, 'read');

  // IDOR guard: a foreign project_id yields zeroed stats, not another's counts.
  if (projectId && !accessibleIds.includes(projectId)) {
    return c.json({
      total: 0,
      pending: 0,
      inProgress: 0,
      completed: 0,
      blocked: 0,
      deferred: 0,
      overdue: 0,
    });
  }

  const conditions = [
    taskAccessSql(user.id, accessibleIds),
    sql`parent_task_id IS NULL`,
  ];

  if (projectId) {
    conditions.push(sql`project_id = ${projectId}`);
  }

  const whereClause = sql.join(conditions, sql` AND `);

  const queryResult = await db.execute(sql`
    SELECT
      COUNT(*) as total,
      COUNT(*) FILTER (WHERE status = 'pending') as pending,
      COUNT(*) FILTER (WHERE status = 'in_progress') as in_progress,
      COUNT(*) FILTER (WHERE status = 'completed') as completed,
      COUNT(*) FILTER (WHERE status = 'blocked') as blocked,
      COUNT(*) FILTER (WHERE status = 'deferred') as deferred,
      COUNT(*) FILTER (WHERE status != 'completed' AND due_date < NOW()) as overdue
    FROM tasks WHERE ${whereClause}
  `);

  const row = queryResult.rows[0];

  return c.json({
    total: Number(row?.total ?? 0),
    pending: Number(row?.pending ?? 0),
    inProgress: Number(row?.in_progress ?? 0),
    completed: Number(row?.completed ?? 0),
    blocked: Number(row?.blocked ?? 0),
    deferred: Number(row?.deferred ?? 0),
    overdue: Number(row?.overdue ?? 0),
  });
});

// GET /api/tasks/unreviewed — Non-completed root tasks never reviewed by AI
taskQueryRouter.get('/unreviewed', async (c) => {
  const user = await getCurrentUser(c);
  const projectId = c.req.query('project_id');
  const limit = parseInt(c.req.query('limit') || '50', 10);

  const accessibleIds = await accessibleProjectIds(user.id, 'read');

  // IDOR guard: a foreign project_id returns nothing, not another's tasks.
  if (projectId && !accessibleIds.includes(projectId)) {
    return c.json([]);
  }

  const conditions = [
    taskAccessCondition(user.id, accessibleIds),
    isNull(tasks.parentTaskId),
    isNull(tasks.reviewedAt),
    sql`${tasks.status} != 'completed'`,
  ];

  if (projectId) {
    conditions.push(eq(tasks.projectId, projectId));
  }

  const result = await db
    .select()
    .from(tasks)
    .where(and(...conditions))
    .orderBy(sql`${tasks.projectId} ASC NULLS LAST`, sql`${tasks.priority} ASC`)
    .limit(limit);

  return c.json(result);
});

// PATCH /api/tasks/:id/review — Mark a task as reviewed
taskQueryRouter.patch('/:id/review', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  const [task] = await db.select().from(tasks).where(eq(tasks.id, id));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');

  const [updated] = await db
    .update(tasks)
    .set({ reviewedAt: new Date() })
    .where(eq(tasks.id, id))
    .returning();

  if (!updated) {
    return c.json({ error: 'Task not found' }, 404);
  }

  return c.json(updated);
});

const searchRouter = new Hono();

// Build a short context snippet around the first occurrence of `q` in `text`,
// with leading/trailing ellipses and collapsed whitespace.
function buildSnippet(text: string, q: string, radius = 40): string {
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) {
    return text.length > radius * 2 ? `${text.slice(0, radius * 2)}…` : text;
  }
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + q.length + radius);
  let snippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
  if (start > 0) snippet = `…${snippet}`;
  if (end < text.length) snippet = `${snippet}…`;
  return snippet;
}

// GET /api/search?q=... — ILIKE search across task titles, descriptions,
// comment content, and project names. Each matched task carries a `match`
// object naming the field that matched (title | description | comment) and a
// context snippet so callers can see why it surfaced.
searchRouter.get('/search', async (c) => {
  const user = await getCurrentUser(c);
  const q = c.req.query('q')?.trim();

  if (!q) {
    return c.json({ tasks: [], projects: [], organizations: [] });
  }

  const pattern = `%${q}%`;

  const accessibleIds = await accessibleProjectIds(user.id, 'read');
  const taskScope = taskAccessCondition(user.id, accessibleIds);
  const projectScope =
    accessibleIds.length > 0 ? inArray(projects.id, accessibleIds) : sql`false`;

  const [titleDescTasks, commentMatches, matchedProjects, matchedOrgs] = await Promise.all([
    db
      .select()
      .from(tasks)
      .where(
        and(
          taskScope,
          // task_number is matched as text because "#12" is how you search for one, and
          // the phone used to do this itself while it held every row.
          sql`(${tasks.title} ILIKE ${pattern} OR ${tasks.description} ILIKE ${pattern} OR CAST(${tasks.taskNumber} AS TEXT) ILIKE ${pattern})`,
        ),
      )
      .orderBy(sql`${tasks.createdAt} DESC`)
      .limit(50),
    db
      .select({ task: tasks, commentContent: comments.content })
      .from(comments)
      .innerJoin(tasks, eq(comments.taskId, tasks.id))
      .where(and(taskScope, sql`${comments.content} ILIKE ${pattern}`))
      .orderBy(sql`${comments.createdAt} DESC`)
      .limit(50),
    db
      .select()
      .from(projects)
      .where(and(projectScope, sql`${projects.name} ILIKE ${pattern}`))
      .orderBy(sql`${projects.createdAt} DESC`)
      .limit(20),
    // Organizations you belong to. Scoped to yours rather than searching every
    // org in the database — a name search shouldn't be a way to enumerate who
    // else uses Lucidity. Someone looking for an org they're NOT in has its
    // handle, and /org/<handle> is the route for that.
    db
      .select({
        id: organizations.id,
        name: organizations.name,
        handle: organizations.handle,
        avatarUrl: organizations.avatarUrl,
        role: organizationMembers.role,
      })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
      .where(
        and(
          eq(organizationMembers.userId, user.id),
          isNull(organizationMembers.suspendedAt),
          sql`(${organizations.name} ILIKE ${pattern} OR ${organizations.handle} ILIKE ${pattern})`,
        ),
      )
      .limit(10),
  ]);

  const ql = q.toLowerCase();
  const byId = new Map<string, any>();

  // Title/description matches take priority over comment matches.
  for (const t of titleDescTasks) {
    const inTitle = t.title.toLowerCase().includes(ql);
    const field = inTitle ? 'title' : 'description';
    const source = inTitle ? t.title : (t.description ?? '');
    byId.set(t.id, { ...t, match: { field, snippet: buildSnippet(source, q) } });
  }

  for (const { task, commentContent } of commentMatches) {
    if (byId.has(task.id)) continue;
    byId.set(task.id, {
      ...task,
      match: { field: 'comment', snippet: buildSnippet(commentContent, q) },
    });
  }

  return c.json({
    tasks: await withSubtaskCounts(
      await withAssignees([...byId.values()]),
      user.id,
      accessibleIds,
    ),
    projects: matchedProjects,
    organizations: matchedOrgs,
  });
});

export { taskQueryRouter, searchRouter };
