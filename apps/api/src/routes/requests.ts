import { Hono } from 'hono';
import { trashTask } from '../lib/taskTrash.js';
import { uuidv7 } from 'uuidv7';
import { db } from '../lib/db.js';
import { taskActor, withTaskActor } from '../lib/taskActivity.js';
import {
  requests,
  tasks,
  projects,
  organizationMembers,
  eq,
  and,
  desc,
  inArray,
  isNull,
  lt,
  sql,
} from '@lucidity/db';
import {
  CreateRequestSchema,
  UpdateRequestSchema,
  PROCUREMENT_PROJECT_KEY,
  PROCUREMENT_PROJECT_NAME,
  taskIdentifier,
} from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import { assertOrgRole, orgRoleFor, assertAssignable, taskReaders } from '../lib/authz.js';
import { allocateTaskNumber } from '../lib/taskNumbers.js';
import { withAssignees } from '../lib/assignees.js';
import { notify, notifyAll } from '../lib/notify.js';
import { badRequestError, forbiddenError, notFoundError } from '../lib/errors.js';

const router = new Hono();

/**
 * How long a request may sit untouched before it counts as stalled.
 *
 * A week, because procurement moves on human timescales — a vendor takes days to
 * answer and nagging on day two is noise. Overridable per sweep so this can be
 * tuned against real behaviour rather than argued about now.
 */
const STALE_AFTER_DAYS = 7;

/**
 * The org's Procurement project, made on first use.
 *
 * Find-or-create rather than something an admin has to set up, because the first
 * person to file a request is exactly the person who doesn't know the project has
 * to exist. Keyed on the reserved key rather than the name so renaming the project
 * to "Purchasing" doesn't orphan every ticket.
 *
 * Owned by whoever triggered it in `userId` terms — that column is creator
 * attribution once a project is in an org, and the org is the tenant.
 */
async function procurementProject(organizationId: string, userId: string) {
  const [existing] = await db
    .select()
    .from(projects)
    .where(
      and(eq(projects.organizationId, organizationId), eq(projects.key, PROCUREMENT_PROJECT_KEY)),
    );
  if (existing) return existing;

  const [created] = await db
    .insert(projects)
    .values({
      id: uuidv7(),
      userId,
      organizationId,
      name: PROCUREMENT_PROJECT_NAME,
      key: PROCUREMENT_PROJECT_KEY,
      visibility: 'shared',
      description: 'Things people have asked for, and what happened to them.',
    })
    .returning();
  return created!;
}

/**
 * Whether this person can see a given request.
 *
 * Org-visible is the default and the point. Private is the exception, and it stays
 * readable by the person who raised it, whoever is doing it, and the admins who own
 * the unassigned queue — a ticket nobody can reach is a ticket nobody can fill.
 */
function canSeePrivate(
  row: { isPrivate: boolean },
  task: { userId: string; assigneeId: string | null },
  userId: string,
  role: string,
): boolean {
  if (!row.isPrivate) return true;
  if (task.userId === userId || task.assigneeId === userId) return true;
  return role === 'owner' || role === 'admin';
}

/**
 * GET /api/requests?organizationId=… — the org's queue, newest first.
 *
 * Guests are refused outright rather than filtered to nothing: a guest reaches
 * named projects, not the organization, and procurement is an org-wide surface.
 */
router.get('/', async (c) => {
  const user = await getCurrentUser(c);
  const organizationId = c.req.query('organizationId');
  if (!organizationId) throw badRequestError('organizationId is required');

  const role = await assertOrgRole(user.id, organizationId, 'member');

  const rows = await db
    .select({ request: requests, task: tasks, forProjectName: projects.name })
    .from(requests)
    .innerJoin(tasks, and(eq(tasks.id, requests.taskId), sql`${tasks.deletedAt} IS NULL`))
    .leftJoin(projects, eq(projects.id, requests.forProjectId))
    .where(eq(requests.organizationId, organizationId))
    .orderBy(desc(requests.id));

  const visible = rows.filter((r) => canSeePrivate(r.request, r.task, user.id, role));
  const withPeople = await withAssignees(visible.map((r) => r.task));
  const byId = new Map(withPeople.map((t) => [t.id, t]));

  return c.json(
    visible.map((r) => ({
      ...r.request,
      task: byId.get(r.task.id) ?? r.task,
      identifier: taskIdentifier(PROCUREMENT_PROJECT_KEY, r.task.taskNumber),
      forProjectName: r.forProjectName,
    })),
  );
});

/**
 * POST /api/requests/sweep-stale — nag about anything that has stopped moving.
 *
 * The complaint this whole feature exists for is that things vanish once they're
 * raised and nobody chases them. Everything else here is a hook on a write; this
 * is the one that has to notice an ABSENCE, so it can't be triggered by the thing
 * it's watching for.
 *
 * Scoped to the caller's own organizations rather than sweeping globally, so a
 * scheduler running as one person can't reach into an org they don't belong to.
 * The daemon calls it daily.
 *
 * Idempotent: `staleNotifiedAt` means each stalled request nags once, and any
 * movement clears it so a ticket that goes quiet again nags again. A sweep that
 * fires every day forever is how a feed teaches people to ignore it.
 */
router.post('/sweep-stale', async (c) => {
  const user = await getCurrentUser(c);
  const days = Number(c.req.query('days') ?? STALE_AFTER_DAYS);
  const cutoff = new Date(Date.now() - days * 86400_000);

  const memberships = await db
    .select({ organizationId: organizationMembers.organizationId, role: organizationMembers.role })
    .from(organizationMembers)
    .where(
      and(eq(organizationMembers.userId, user.id), isNull(organizationMembers.suspendedAt)),
    );
  const orgIds = memberships
    .filter((m) => m.role !== 'guest')
    .map((m) => m.organizationId);
  if (orgIds.length === 0) return c.json({ swept: 0 });

  const stalled = await db
    .select({ request: requests, task: tasks })
    .from(requests)
    .innerJoin(tasks, and(eq(tasks.id, requests.taskId), sql`${tasks.deletedAt} IS NULL`))
    .where(
      and(
        inArray(requests.organizationId, orgIds),
        isNull(requests.staleNotifiedAt),
        // Only things still in flight. A received or parked request isn't stalled,
        // it's finished with.
        inArray(tasks.status, ['pending', 'in_progress', 'blocked']),
        lt(requests.updatedAt, cutoff),
      ),
    );

  let swept = 0;
  for (const row of stalled) {
    const label = taskIdentifier(PROCUREMENT_PROJECT_KEY, row.task.taskNumber) ?? row.task.title;
    const summary = `${label} hasn't moved in ${days} days — ${row.task.title}`;

    const [holder] = await taskReaders([row.task.assigneeId], row.task);
    if (holder) {
      await notify({
        userId: holder,
        kind: 'stale',
        summary,
        targetType: 'request',
        targetId: row.request.id,
        actorId: null,
      });
    } else {
      // Nobody who can still open it holds it, so it goes to whoever owns the queue. An unassigned
      // request nagging nobody is exactly the hole this is filling.
      const admins = await db
        .select({ userId: organizationMembers.userId })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, row.request.organizationId),
            isNull(organizationMembers.suspendedAt),
            inArray(organizationMembers.role, ['owner', 'admin']),
          ),
        );
      await notifyAll(
        admins.map((a) => a.userId),
        { kind: 'stale', summary: `${summary} (nobody has taken it)`, targetType: 'request', targetId: row.request.id, actorId: null },
      );
    }

    await db
      .update(requests)
      .set({ staleNotifiedAt: new Date() })
      .where(eq(requests.id, row.request.id));
    swept++;
  }

  return c.json({ swept });
});

/** POST /api/requests — what the card sends. */
router.post('/', async (c) => {
  const user = await getCurrentUser(c);
  const body = await c.req.json();
  const parsed = CreateRequestSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues }, 400);
  const input = parsed.data;

  await assertOrgRole(user.id, input.organizationId, 'member');

  // The project this is FOR has to be one they can already reach, or a request
  // becomes a way to confirm which project ids exist.
  if (input.forProjectId) {
    const [target] = await db
      .select({ organizationId: projects.organizationId })
      .from(projects)
      .where(eq(projects.id, input.forProjectId));
    if (!target || target.organizationId !== input.organizationId) {
      throw badRequestError('That project is not in this organization');
    }
  }

  const project = await procurementProject(input.organizationId, user.id);

  // Unassigned is a legitimate outcome, not a failure — it lands in the queue the
  // admins watch and someone takes it there. Only a named assignee is checked.
  if (input.assigneeId) {
    await assertAssignable(input.assigneeId, project.id, user.id);
  }

  const taskId = input.id ?? uuidv7();
  const taskNumber = await allocateTaskNumber(project.id);

  const [task] = await withTaskActor(taskActor(c, user.id), (database) => database
    .insert(tasks)
    .values({
      id: taskId,
      userId: user.id,
      projectId: project.id,
      assigneeId: input.assigneeId ?? null,
      title: input.title,
      taskNumber,
      dueDate: input.dueDate ?? null,
      status: 'pending',
    })
    .returning());

  const [request] = await db
    .insert(requests)
    .values({
      id: uuidv7(),
      taskId,
      organizationId: input.organizationId,
      kind: input.kind,
      quantity: input.quantity ?? null,
      forProjectId: input.forProjectId ?? null,
      isPrivate: input.isPrivate,
      notes: input.notes ?? null,
    })
    .returning();

  if (input.assigneeId) {
    await notify({
      userId: input.assigneeId,
      kind: 'assigned',
      summary: `${taskIdentifier(PROCUREMENT_PROJECT_KEY, taskNumber)} — ${input.title}`,
      targetType: 'request',
      targetId: request!.id,
      actorId: user.id,
    });
  }

  return c.json(
    {
      ...request!,
      task: task!,
      identifier: taskIdentifier(PROCUREMENT_PROJECT_KEY, taskNumber),
      forProjectName: null,
    },
    201,
  );
});

router.get('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const [row] = await db
    .select({ request: requests, task: tasks, forProjectName: projects.name })
    .from(requests)
    .innerJoin(tasks, and(eq(tasks.id, requests.taskId), sql`${tasks.deletedAt} IS NULL`))
    .leftJoin(projects, eq(projects.id, requests.forProjectId))
    .where(eq(requests.id, c.req.param('id')));
  if (!row) throw notFoundError('Request not found');

  const role = await orgRoleFor(user.id, row.request.organizationId);
  if (!role || role === 'guest') throw notFoundError('Request not found');
  if (!canSeePrivate(row.request, row.task, user.id, role)) {
    throw notFoundError('Request not found');
  }

  const [task] = await withAssignees([row.task]);
  return c.json({
    ...row.request,
    task: task ?? row.task,
    identifier: taskIdentifier(PROCUREMENT_PROJECT_KEY, row.task.taskNumber),
    forProjectName: row.forProjectName,
  });
});

/**
 * PATCH /api/requests/:id — edit the request, take it, or move it along.
 *
 * Anyone in the org can pick up an unassigned request or move one they hold;
 * rewriting what was asked for is the requester's or an admin's. That split is the
 * accountability the feature exists for — "someone changed my order" has to have
 * an answer.
 */
router.patch('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const body = await c.req.json();
  const parsed = UpdateRequestSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues }, 400);
  const input = parsed.data;

  const [row] = await db
    .select({ request: requests, task: tasks })
    .from(requests)
    .innerJoin(tasks, and(eq(tasks.id, requests.taskId), sql`${tasks.deletedAt} IS NULL`))
    .where(eq(requests.id, c.req.param('id')));
  if (!row) throw notFoundError('Request not found');

  const role = await orgRoleFor(user.id, row.request.organizationId);
  if (!role || role === 'guest') throw notFoundError('Request not found');
  if (!canSeePrivate(row.request, row.task, user.id, role)) {
    throw notFoundError('Request not found');
  }

  const isRequester = row.task.userId === user.id;
  const isAdmin = role === 'owner' || role === 'admin';
  const editsContent =
    input.title !== undefined ||
    input.quantity !== undefined ||
    input.forProjectId !== undefined ||
    input.notes !== undefined ||
    input.isPrivate !== undefined;
  if (editsContent && !isRequester && !isAdmin) {
    throw forbiddenError('Only the person who raised this can change what it says');
  }

  if (input.assigneeId) {
    await assertAssignable(input.assigneeId, row.task.projectId!, row.task.userId);
  }

  const taskUpdate: Record<string, unknown> = {};
  if (input.title !== undefined) taskUpdate['title'] = input.title;
  if (input.assigneeId !== undefined) taskUpdate['assigneeId'] = input.assigneeId;
  if (input.dueDate !== undefined) taskUpdate['dueDate'] = input.dueDate;
  if (input.status !== undefined) {
    taskUpdate['status'] = input.status;
    taskUpdate['completedAt'] = input.status === 'completed' ? new Date() : null;
  }
  if (Object.keys(taskUpdate).length > 0) {
    await withTaskActor(taskActor(c, user.id), (database) =>
      database.update(tasks).set(taskUpdate).where(eq(tasks.id, row.task.id)));
  }

  const requestUpdate: Record<string, unknown> = {};
  if (input.quantity !== undefined) requestUpdate['quantity'] = input.quantity;
  if (input.forProjectId !== undefined) requestUpdate['forProjectId'] = input.forProjectId;
  if (input.notes !== undefined) requestUpdate['notes'] = input.notes;
  if (input.isPrivate !== undefined) requestUpdate['isPrivate'] = input.isPrivate;
  // Any movement at all resets the nag clock, so a ticket that goes quiet again is
  // allowed to nag again. What's being measured is stalling, not age.
  if (Object.keys(taskUpdate).length > 0) requestUpdate['staleNotifiedAt'] = null;

  if (Object.keys(requestUpdate).length > 0) {
    requestUpdate['updatedAt'] = new Date();
    await db.update(requests).set(requestUpdate).where(eq(requests.id, row.request.id));
  }

  const [updated] = await db
    .select({ request: requests, task: tasks, forProjectName: projects.name })
    .from(requests)
    .innerJoin(tasks, and(eq(tasks.id, requests.taskId), sql`${tasks.deletedAt} IS NULL`))
    .leftJoin(projects, eq(projects.id, requests.forProjectId))
    .where(eq(requests.id, row.request.id));

  // Only on an actual change of hands. Taking one yourself tells nobody, which is
  // what `notify` does with the actor's own row anyway.
  if (input.assigneeId && input.assigneeId !== row.task.assigneeId) {
    await notify({
      userId: input.assigneeId,
      kind: 'assigned',
      summary: `${taskIdentifier(PROCUREMENT_PROJECT_KEY, updated!.task.taskNumber)} — ${updated!.task.title}`,
      targetType: 'request',
      targetId: row.request.id,
      actorId: user.id,
    });
  }

  const [task] = await withAssignees([updated!.task]);
  return c.json({
    ...updated!.request,
    task: task ?? updated!.task,
    identifier: taskIdentifier(PROCUREMENT_PROJECT_KEY, updated!.task.taskNumber),
    forProjectName: updated!.forProjectName,
  });
});

/**
 * DELETE /api/requests/:id — the requester or an admin, and it takes the task with
 * it (the FK cascades). Nobody else, or "who cancelled my order" has no answer.
 */
router.delete('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const [row] = await db
    .select({ request: requests, task: tasks })
    .from(requests)
    .innerJoin(tasks, and(eq(tasks.id, requests.taskId), sql`${tasks.deletedAt} IS NULL`))
    .where(eq(requests.id, c.req.param('id')));
  if (!row) throw notFoundError('Request not found');

  const role = await orgRoleFor(user.id, row.request.organizationId);
  if (!role || role === 'guest') throw notFoundError('Request not found');
  if (row.task.userId !== user.id && role !== 'owner' && role !== 'admin') {
    throw forbiddenError('Only the person who raised this can delete it');
  }

  await trashTask(row.task.id, taskActor(c, user.id));
  return c.body(null, 204);
});

export default router;
