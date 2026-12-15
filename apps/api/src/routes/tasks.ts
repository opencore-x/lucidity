import { OccurrenceIdentitySchema } from '@lucidity/shared';
import { resolveSyncOccurrence } from '../lib/taskOccurrences.js';
import { Hono, type Context } from 'hono';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { db, withDatabaseTransaction } from '../lib/db.js';
import { tasks, taskAgentRuns, users, projects, projectMembers, organizationMembers, eq, and, asc, desc, isNull, sql, type SQL } from '@lucidity/db';
import { CreateTaskSchema, UpdateTaskSchema, HandleSchema, TASK_SYNC_OPERATION_HEADER } from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import { allocateTaskNumber } from '../lib/taskNumbers.js';
import { notifyTaskAssignment, taskAssignmentMutation } from '../lib/taskAssignment.js';
import { withAssignees } from '../lib/assignees.js';
import { withSubtaskCounts } from '../lib/subtaskCounts.js';
import { taskActor, withTaskActor } from '../lib/taskActivity.js';
import { trashTask } from '../lib/taskTrash.js';
import { updateOccurrence } from '../lib/taskOccurrences.js';
import { assertTaskTreeWrite, assertValidParent } from '../lib/taskTree.js';
import {
  existingScheduledTask, parseAgentRunInput, requireAgentRunComputer, runView, taskAgentRunFor, TaskAgentRunCreateSchema,
} from '../lib/taskAgentRuns.js';
import {
  accessibleProjectIds,
  assertAssignable,
  assertProjectAccess,
  assertProjectMembership,
  assertTaskAccess,
  taskAccessCondition,
} from '../lib/authz.js';

const router = new Hono();

router.get('/', async (c) => {
  const user = await getCurrentUser(c);

  const status = c.req.query('status');
  const assigneeId = c.req.query('assignee_id');
  const assigneeHandle = c.req.query('assignee_handle');
  if (assigneeId !== undefined && assigneeId !== 'none' && !z.uuid().safeParse(assigneeId).success)
    return c.json({ error: 'Invalid assignee_id' }, 400);
  const handle = assigneeHandle === undefined ? undefined : HandleSchema.safeParse(assigneeHandle.replace(/^@/, ''));
  if (handle && !handle.success) return c.json({ error: 'Invalid assignee_handle' }, 400);
  if (assigneeId !== undefined && assigneeHandle !== undefined)
    return c.json({ error: 'Choose assignee_id or assignee_handle' }, 400);
  const projectId = c.req.query('project_id');
  const parentTaskId = c.req.query('parent_task_id');
  if (parentTaskId !== undefined && !z.uuid().safeParse(parentTaskId).success)
    return c.json({ error: 'Invalid parent_task_id' }, 400);
  // `project_id=none` asks for the Inbox. It has to be spelled out because an absent
  // project_id already means "every project you can read", so there was no way to say
  // "the ones in no project at all". taskAccessCondition already pins those to your own
  // user id, so this narrows the scope and can't widen it.
  const inboxOnly = projectId === 'none';
  const milestoneId = c.req.query('milestone_id');
  const taskNumber = c.req.query('task_number');
  const rootOnly = c.req.query('root_only') === 'true';
  // Everything that isn't completed. `status` is an exact match, so there was no way to
  // say "the ones still on the hook" without naming all four other statuses.
  const openOnly = c.req.query('open') === 'true';
  const dueBefore = c.req.query('due_before');
  const dueAfter = c.req.query('due_after');
  const createdAfter = c.req.query('created_after');
  const createdBefore = c.req.query('created_before');
  // Tasks made by voice in Fast AI, which carry the words they were heard as.
  const spokenOnly = c.req.query('spoken') === 'true';
  const sortBy = c.req.query('sort_by');
  const limit = Math.min(
    Math.max(parseInt(c.req.query('limit') || '50', 10) || 50, 1),
    200,
  );
  const offset = Math.max(parseInt(c.req.query('offset') || '0', 10) || 0, 0);

  // Scope to tasks the user can read: personal Inbox tasks plus tasks in any
  // accessible project (owned now; shared/public once enabled).
  const accessibleIds = await accessibleProjectIds(user.id, 'read');

  // IDOR guard: an explicit project_id filter must itself be accessible, rather
  // than relying on the scope condition to silently exclude foreign projects.
  if (projectId && !inboxOnly && !accessibleIds.includes(projectId)) {
    return c.json({ tasks: [], total: 0, hasMore: false });
  }

  const conditions = [taskAccessCondition(user.id, accessibleIds)];
  if (parentTaskId) conditions.push(eq(tasks.parentTaskId, parentTaskId));

  if (assigneeId !== undefined) conditions.push(assigneeId === 'none' ? isNull(tasks.assigneeId) : eq(tasks.assigneeId, assigneeId));
  if (handle?.success) conditions.push(sql`${tasks.assigneeId} IN (
    SELECT ${users.id} FROM ${users} WHERE lower(${users.handle}) = ${handle.data.toLowerCase()}
  )`);

  if (status) {
    conditions.push(sql`${tasks.status} = ${status}`);
  }
  if (inboxOnly) {
    conditions.push(isNull(tasks.projectId));
  } else if (projectId) {
    conditions.push(eq(tasks.projectId, projectId));
  }
  if (milestoneId) {
    conditions.push(eq(tasks.milestoneId, milestoneId));
  }
  if (taskNumber) {
    conditions.push(eq(tasks.taskNumber, parseInt(taskNumber, 10)));
  }
  if (rootOnly) {
    conditions.push(isNull(tasks.parentTaskId));
  }
  if (openOnly) {
    conditions.push(sql`${tasks.status} != 'completed'`);
  }
  if (dueBefore) {
    conditions.push(sql`${tasks.dueDate} <= ${new Date(dueBefore)}`);
  }
  if (dueAfter) {
    conditions.push(sql`${tasks.dueDate} >= ${new Date(dueAfter)}`);
  }
  if (createdAfter) {
    conditions.push(sql`${tasks.createdAt} >= ${new Date(createdAfter)}`);
  }
  if (createdBefore) {
    conditions.push(sql`${tasks.createdAt} <= ${new Date(createdBefore)}`);
  }
  if (spokenOnly) {
    conditions.push(sql`(${tasks.captureContext}->>'heard') IS NOT NULL`);
  }

  const where = and(...conditions);

  // Default ordering: manually-positioned tasks keep their drag order, but unpositioned
  // tasks (position NULL) sort FIRST, newest-first among them — so a freshly created task
  // naturally lands at the top and STAYS there. NULLS FIRST (not LAST) is what makes the
  // server agree with the optimistic prepend; with NULLS LAST a new NULL-position task
  // sorted after any positioned tasks and visibly jumped to the bottom on refetch.
  // sort_by is opt-in and overrides this.
  const orderByClause =
    sortBy === 'created_desc'
      ? [desc(tasks.createdAt)]
      : sortBy === 'created_asc'
        ? [asc(tasks.createdAt)]
        : sortBy === 'updated_desc'
          ? [desc(tasks.updatedAt)]
          : [sql`${tasks.position} ASC NULLS FIRST`, desc(tasks.createdAt)];

  const [allTasks, countResult] = await Promise.all([
    db
      .select()
      .from(tasks)
      .where(where)
      .orderBy(...orderByClause)
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)` })
      .from(tasks)
      .where(where),
  ]);

  const total = Number(countResult[0]?.count ?? 0);

  return c.json({
    tasks: await withSubtaskCounts(
      await withAssignees(allTasks),
      user.id,
      accessibleIds,
    ),
    total,
    hasMore: offset + allTasks.length < total,
  });
});

router.post('/', taskAssignmentMutation, c => createTask(c, false));
router.post('/scheduled-agent', taskAssignmentMutation, c => createTask(c, true));

async function createTask(c: Context, scheduled: boolean) {
  const body = await c.req.json();
  const user = await getCurrentUser(c);
  const parsed = CreateTaskSchema.safeParse(body);

  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  // Block creating recurring task without a dueDate
  if (parsed.data.recurringFrequency && !parsed.data.dueDate) {
    return c.json(
      { error: 'Cannot set recurring frequency without a due date' },
      400,
    );
  }

  // Honor a client-supplied UUIDv7 (optimistic-create stable id); otherwise mint one.
  const id = parsed.data.id ?? uuidv7();

  // Adding a task to a project requires write access to that project.
  if (parsed.data.projectId) {
    await assertProjectAccess(user.id, parsed.data.projectId, 'write');
  }

  if (parsed.data.assigneeId) {
    await assertAssignable(parsed.data.assigneeId, parsed.data.projectId ?? null, user.id);
  }

  if (parsed.data.parentTaskId) {
    await assertValidParent(id, parsed.data.parentTaskId, parsed.data.projectId ?? null, user.id);
  }

  const run = scheduled ? parseAgentRunInput(TaskAgentRunCreateSchema, body.agentRun) : undefined;
  const actor = taskActor(c, user.id);
  const insert = async () => {
    const taskNumber = parsed.data.projectId ? await allocateTaskNumber(parsed.data.projectId) : null;
    const [task] = await withTaskActor(actor, database => database.insert(tasks)
      .values({ ...parsed.data, id, userId: user.id, taskNumber }).returning());
    const [saved] = await db.select().from(tasks).where(eq(tasks.id, task.id));
    return saved;
  };
  if (!run) {
    const saved = await insert();
    await notifyTaskAssignment(saved, user);
    return c.json(saved, 201);
  }

  const { computerId, repoId, runAt, workerId } = run.schedule;
  await requireAgentRunComputer(c, user.id, computerId);
  return withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${run.scheduleKey}, 0))`);
    const previous = await existingScheduledTask(user.id, run, parsed.data.title, parsed.data.description);
    if (previous) return c.json(previous);
    if (parsed.data.status !== 'pending' || parsed.data.recurringFrequency) {
      return c.json({ error: 'Schedule an agent on a pending, one-time task.' }, 400);
    }
    if (Date.parse(runAt) <= Date.now()) {
      return c.json({ error: 'Choose a future time for the agent run.' }, 400);
    }
    const saved = await insert();
    const [row] = await db.insert(taskAgentRuns).values({
      id: uuidv7(), scheduleKey: run.scheduleKey, taskId: id, userId: user.id,
      computerId, repoId, workerId: workerId ?? uuidv7(), newWorktree: !workerId, runAt: new Date(runAt),
      title: saved.title, description: saved.description,
    }).returning();
    await notifyTaskAssignment(saved, user);
    return c.json({ ...saved, agentRun: runView(row) }, 201);
  });
}

// Reorder route must come before /:id to avoid matching "reorder" as a UUID
router.patch('/reorder', async (c) => {
  const user = await getCurrentUser(c);
  const body = await c.req.json();
  const { taskIds } = body as { taskIds: string[] };

  if (!Array.isArray(taskIds)) {
    return c.json({ error: 'taskIds must be an array' }, 400);
  }

  // Scope to what the user may WRITE, not to what they authored. Keying this on
  // tasks.userId meant an `edit` member reordering a shared board silently
  // updated zero rows for every card a colleague had created, and still got a
  // 200 back. `updated` can still come back short of taskIds.length if the
  // client sends something out of scope — the client should treat that as a
  // failed reorder and refetch.
  const writableProjectIds = await accessibleProjectIds(user.id, 'write');
  const writableTasks = taskAccessCondition(user.id, writableProjectIds);

  // Update position for each task based on array index
  const updates = await Promise.all(
    taskIds.map((id, index) =>
      db
        .update(tasks)
        .set({ position: index })
        .where(and(eq(tasks.id, id), writableTasks))
        .returning(),
    ),
  );

  if (c.req.header(TASK_SYNC_OPERATION_HEADER) && updates.flat().length !== taskIds.length) {
    return c.json({ error: 'Some tasks are no longer writable.', code: 'SYNC_REORDER_ACCESS' }, 403);
  }
  return c.json({ updated: updates.flat().length });
});

router.get('/:id/assignees', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  if (!z.uuid().safeParse(id).success) return c.json({ error: 'Invalid task ID' }, 400);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'read');
  let eligible = eq(users.id, task.userId);
  if (task.projectId) {
    await assertProjectMembership(user.id, task.projectId);
    const [project] = await db.select().from(projects).where(eq(projects.id, task.projectId));
    // Matches no one for a personal project, whose organization_id is NULL.
    const inOrg = (condition: SQL) => sql`EXISTS (SELECT 1 FROM ${organizationMembers}
      WHERE ${organizationMembers.organizationId} = ${project!.organizationId}::uuid
        AND ${organizationMembers.userId} = ${users.id} AND ${condition})`;
    const active = sql`${organizationMembers.suspendedAt} IS NULL`;
    const creator = sql`${users.id} = ${project!.userId}::uuid`;
    eligible = sql`(${project!.organizationId ? sql`(${creator} AND ${inOrg(active)})` : creator}
      OR EXISTS (SELECT 1 FROM ${projectMembers} WHERE ${projectMembers.projectId} = ${task.projectId}::uuid AND ${projectMembers.userId} = ${users.id})
      OR ${inOrg(sql`${organizationMembers.role} <> 'guest' AND ${active}`)})
      AND NOT ${inOrg(sql`${organizationMembers.suspendedAt} IS NOT NULL`)}`;
  }
  return c.json(await db.select({ id: users.id, name: users.name, handle: users.handle, avatarUrl: users.avatarUrl })
    .from(users).where(eligible).orderBy(asc(users.name), asc(users.id)));
});

router.get('/:id', async (c) => {
  const id = c.req.param('id');
  const user = await getCurrentUser(c);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id));

  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'read');
  const accessibleIds = await accessibleProjectIds(user.id, 'read');
  const [detail] = await withSubtaskCounts(await withAssignees([task]), user.id, accessibleIds);
  const agentRun = task.userId === user.id ? await taskAgentRunFor(user.id, id) : undefined;
  return c.json(agentRun ? { ...detail, agentRun: runView(agentRun) } : detail);
});

router.patch('/:id', taskAssignmentMutation, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const parsed = UpdateTaskSchema.safeParse(body);
  const user = await getCurrentUser(c);

  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  // Fetch current task to validate recurring constraints
  const [existingTask] = await db.select().from(tasks).where(eq(tasks.id, id));

  if (!existingTask) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, existingTask, 'write');
  if (existingTask.recurringFrequency && parsed.data.status !== undefined && parsed.data.recurringFrequency !== null && (parsed.data.status === 'completed' || existingTask.status === 'completed')) {
    return c.json({ error: 'Change the selected occurrence instead of the series status', code: 'OCCURRENCE_REQUIRED' }, 409);
  }
  if (parsed.data.recurringReminder && !(parsed.data.recurringFrequency ?? existingTask.recurringFrequency)) {
    return c.json({ error: 'A repeating reminder requires a repeating task' }, 400);
  }
  if (parsed.data.parentTaskId) {
    await assertValidParent(id, parsed.data.parentTaskId,
      parsed.data.projectId !== undefined ? parsed.data.projectId : existingTask.projectId, user.id);
  }

  // Determine the effective dueDate after this update
  const effectiveDueDate =
    parsed.data.dueDate !== undefined
      ? parsed.data.dueDate
      : existingTask.dueDate;

  // Block setting recurringFrequency without a dueDate
  if (parsed.data.recurringFrequency && !effectiveDueDate) {
    return c.json(
      { error: 'Cannot set recurring frequency without a due date' },
      400,
    );
  }

  // If clearing dueDate, also clear recurringFrequency
  const updateData: Record<string, any> = { ...parsed.data };
  if (parsed.data.dueDate !== undefined) {
    updateData.dueDatePrecision = null;
    updateData.dueTimeZone = null;
  }
  if (parsed.data.dueDate === null && existingTask.recurringFrequency) {
    updateData.recurringFrequency = null;
  }

  // Authorize project changes; the database owns number allocation and aliases.
  if (
    parsed.data.projectId !== undefined &&
    parsed.data.projectId !== existingTask.projectId
  ) {
    await assertTaskTreeWrite(id, user.id);
    if (parsed.data.projectId) {
      // Moving a task into a project requires write access to the destination.
      await assertProjectAccess(user.id, parsed.data.projectId, 'write');
    }
    // Use the row locked by the mutation, since another client may have moved
    // this task after our read. Never overwrite its number or identifier history.
  }

  // Validate the assignee against where the task will END UP, since this same
  // request may be moving it to another project. Runs after the destination's
  // write check above, so we never probe membership of a project the caller
  // can't already write to.
  if (parsed.data.assigneeId) {
    const effectiveProjectId =
      parsed.data.projectId !== undefined
        ? parsed.data.projectId
        : existingTask.projectId;
    await assertAssignable(parsed.data.assigneeId, effectiveProjectId, existingTask.userId);
  }

  const [updated] = await withTaskActor(taskActor(c, user.id), (database) => database
    .update(tasks)
    .set(updateData)
    .where(eq(tasks.id, id))
    .returning());

  if (parsed.data.assigneeId && updated) {
    await notifyTaskAssignment(updated, user, existingTask.assigneeId);
  }

  // Propagate dueDate to all descendants if it changed
  if (parsed.data.dueDate !== undefined && !existingTask.recurringFrequency && !parsed.data.recurringFrequency) {
    await withTaskActor(taskActor(c, user.id), (database) => database.execute(sql`
      WITH RECURSIVE descendants AS (
        SELECT id FROM tasks WHERE parent_task_id = ${id} AND deleted_at IS NULL
        UNION ALL
        SELECT t.id FROM tasks t
        JOIN descendants d ON t.parent_task_id = d.id WHERE t.deleted_at IS NULL
      )
      UPDATE tasks
      -- Raw Date parameters use the Node host timezone, unlike Drizzle's column mapper.
      SET due_date = ${updated.dueDate?.toISOString() ?? null}::timestamp
      WHERE id IN (SELECT id FROM descendants)
    `));
  }

  const [saved] = await db.select().from(tasks).where(eq(tasks.id, id));
  return c.json(saved);
});

router.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const user = await getCurrentUser(c);

  // Verify task exists and the user may write it
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id));

  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');

  await trashTask(id, taskActor(c, user.id), c.req.header(TASK_SYNC_OPERATION_HEADER));

  return c.body(null, 204);
});

router.patch('/:id/complete', async (c) => {
  const id = c.req.param('id');
  const user = await getCurrentUser(c);

  const [task] = await db.select().from(tasks).where(eq(tasks.id, id));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');

  const body = await c.req.json().catch(() => ({}));
  const parsed = z.object({ occurrenceId: z.uuid().optional(), occurrenceIdentity: OccurrenceIdentitySchema.optional(), state: z.enum(['pending', 'completed']).optional() }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Invalid completion request' }, 400);
  if (task.recurringFrequency || parsed.data.occurrenceId) {
    if (!parsed.data.occurrenceId || !parsed.data.state) return c.json({
      error: 'Choose the occurrence and its desired state. Update your client to complete repeating tasks.',
      code: 'OCCURRENCE_REQUIRED', task,
    }, 409);
    // Route through the same access/identity validation as individual occurrence editing.
    const occurrence = await resolveSyncOccurrence(id, parsed.data.occurrenceId, c.req.header(TASK_SYNC_OPERATION_HEADER) ? parsed.data.occurrenceIdentity : undefined);
    if (!occurrence) return c.json({ error: 'Occurrence not found' }, 404);
    if (occurrence.state === 'cancelled') return c.json({ error: 'This occurrence was cancelled by a series edit' }, 409);
    const result = await updateOccurrence(id, occurrence.id, { state: parsed.data.state }, taskActor(c, user.id));
    return c.json(result.task);
  }
  const state = parsed.data.state ?? (task.status === 'completed' ? 'pending' : 'completed');
  const [updated] = await withTaskActor(taskActor(c, user.id), (database) => database.update(tasks)
    .set({ status: state, completedAt: state === 'completed' ? sql`coalesce(${tasks.completedAt}, now() AT TIME ZONE 'UTC')` : null })
    .where(eq(tasks.id, id)).returning());
  return c.json(updated);
});

export default router;
