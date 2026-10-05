import { OccurrenceIdentitySchema } from '@lucidity/shared';
import { resolveSyncOccurrence } from '../lib/taskOccurrences.js';
import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { db } from '../lib/db.js';
import { tasks, projects, eq, and, asc, desc, isNull, sql } from '@lucidity/db';
import { CreateTaskSchema, UpdateTaskSchema, taskIdentifier, TASK_SYNC_OPERATION_HEADER } from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import { allocateTaskNumber } from '../lib/taskNumbers.js';
import { notify } from '../lib/notify.js';
import { withAssignees } from '../lib/assignees.js';
import { withSubtaskCounts } from '../lib/subtaskCounts.js';
import { taskActor, withTaskActor } from '../lib/taskActivity.js';
import { trashTask } from '../lib/taskTrash.js';
import { updateOccurrence } from '../lib/taskOccurrences.js';
import { assertTaskTreeWrite, assertValidParent } from '../lib/taskTree.js';
import {
  accessibleProjectIds,
  assertAssignable,
  assertProjectAccess,
  assertTaskAccess,
  taskAccessCondition,
} from '../lib/authz.js';

const router = new Hono();

router.get('/', async (c) => {
  const user = await getCurrentUser(c);

  const status = c.req.query('status');
  const projectId = c.req.query('project_id');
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
  // Tasks made by voice in Fast mode, which carry the words they were heard as.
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

router.post('/', async (c) => {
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

  let taskNumber: number | null = null;
  if (parsed.data.projectId) {
    taskNumber = await allocateTaskNumber(parsed.data.projectId);
  }

  const [newTask] = await withTaskActor(taskActor(c, user.id), (database) => database
    .insert(tasks)
    .values({ ...parsed.data, id, userId: user.id, taskNumber })
    .returning());
  const [saved] = await db.select().from(tasks).where(eq(tasks.id, newTask.id));
  return c.json(saved, 201);
});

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

router.get('/:id', async (c) => {
  const id = c.req.param('id');
  const user = await getCurrentUser(c);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id));

  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'read');
  return c.json(task);
});

router.patch('/:id', async (c) => {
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

  // Assign new taskNumber when projectId changes
  if (
    parsed.data.projectId !== undefined &&
    parsed.data.projectId !== existingTask.projectId
  ) {
    await assertTaskTreeWrite(id, user.id);
    if (parsed.data.projectId) {
      // Moving a task into a project requires write access to the destination.
      await assertProjectAccess(user.id, parsed.data.projectId, 'write');
      // The database allocates all subtree numbers in the mutation transaction.
      updateData.taskNumber = null;
    } else {
      updateData.taskNumber = null;
    }

    // Keep whatever it used to answer to. A move allocates a fresh number in the
    // destination, so the old identifier is gone the instant this writes — and
    // it can't be reconstructed afterwards. Resolving these back to the task is
    // a later, mostly-web concern; recording them can't wait for it.
    if (existingTask.projectId && existingTask.taskNumber != null) {
      const [from] = await db
        .select({ key: projects.key })
        .from(projects)
        .where(eq(projects.id, existingTask.projectId));
      const old = taskIdentifier(from?.key, existingTask.taskNumber);
      if (old) {
        updateData.previousIdentifiers = [
          ...(existingTask.previousIdentifiers ?? []),
          old,
        ];
      }
    }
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

  // Being put on something is the one change you can't find out about by looking
  // at your own screens. Only on an actual change of hands — re-saving a task
  // that was already yours is not news.
  if (
    parsed.data.assigneeId &&
    parsed.data.assigneeId !== existingTask.assigneeId &&
    updated
  ) {
    const [assignedProject] = updated.projectId
      ? await db
          .select({ key: projects.key })
          .from(projects)
          .where(eq(projects.id, updated.projectId))
      : [];
    const label = taskIdentifier(assignedProject?.key, updated.taskNumber);
    await notify({
      userId: parsed.data.assigneeId,
      kind: 'assigned',
      summary: label ? `${label} — ${updated.title}` : updated.title,
      targetType: 'task',
      targetId: updated.id,
      actorId: user.id,
    });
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
