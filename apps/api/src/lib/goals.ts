import {
  goals,
  goalLinks,
  goalChecks,
  goalActions,
  tasks,
  projects,
  habits,
  habitCheckIns,
  taskEvents,
  eq,
  and,
  inArray,
  desc,
  gte,
  sql,
} from '@lucidity/db';
import {
  GoalSchema,
  GoalCheckSchema,
  GoalActionSchema,
  goalReferenceKey,
  goalPeriod,
  studioLocalDate,
  shiftStudioDate,
  type Goal,
  type GoalReference,
  type GoalCandidate,
  type GoalDetail,
  type GoalEvidence,
  type GoalTrackingContext,
} from '@lucidity/shared';
import { db } from './db.js';
import { accessibleProjectIds, taskAccessCondition } from './authz.js';
import { notFoundError } from './errors.js';

export async function ownedGoal(userId: string, id: string): Promise<Goal> {
  const [row] = await db
    .select()
    .from(goals)
    .where(and(eq(goals.userId, userId), eq(goals.id, id)));
  if (!row) throw notFoundError('Goal not found.');
  return GoalSchema.parse({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/** Resolve titles on every read, including old evidence and completed actions. */
export async function resolveGoalReferences(
  userId: string,
  references: GoalReference[],
): Promise<Map<string, GoalCandidate>> {
  const readable = await accessibleProjectIds(userId, 'read');
  const ids = (kind: GoalReference['kind']) =>
    references.filter((ref) => ref.kind === kind).map((ref) => ref.id);
  const [taskRows, projectRows, habitRows] = await Promise.all([
    ids('task').length
      ? db
          .select()
          .from(tasks)
          .where(
            and(
              taskAccessCondition(userId, readable),
              inArray(tasks.id, ids('task')),
            ),
          )
      : [],
    ids('project').length && readable.length
      ? db
          .select()
          .from(projects)
          .where(
            and(
              inArray(projects.id, readable),
              inArray(projects.id, ids('project')),
            ),
          )
      : [],
    ids('habit').length
      ? db
          .select()
          .from(habits)
          .where(
            and(eq(habits.userId, userId), inArray(habits.id, ids('habit'))),
          )
      : [],
  ]);
  const result: GoalCandidate[] = [
    ...taskRows.map((row) => ({
      kind: 'task' as const,
      id: row.id,
      title: row.title,
      description: row.description,
      updatedAt: row.updatedAt?.toISOString() ?? null,
      status: row.status,
      projectId: row.projectId,
    })),
    ...projectRows.map((row) => ({
      kind: 'project' as const,
      id: row.id,
      title: row.name,
      description: row.description,
      updatedAt: row.updatedAt?.toISOString() ?? null,
      status: row.isArchived ? 'archived' : 'active',
      projectId: null,
    })),
    ...habitRows.map((row) => ({
      kind: 'habit' as const,
      id: row.id,
      title: row.name,
      description: row.goal,
      updatedAt: row.updatedAt.toISOString(),
      status: row.archived ? 'archived' : 'active',
      projectId: null,
    })),
  ];
  return new Map(result.map((row) => [goalReferenceKey(row), row]));
}

export async function goalDetail(
  userId: string,
  goal: Goal,
): Promise<GoalDetail> {
  const [links, checks, actions] = await Promise.all([
    db.select().from(goalLinks).where(eq(goalLinks.goalId, goal.id)),
    db
      .select()
      .from(goalChecks)
      .where(eq(goalChecks.goalId, goal.id))
      .orderBy(desc(goalChecks.checkedAt))
      .limit(100),
    db
      .select()
      .from(goalActions)
      .where(eq(goalActions.goalId, goal.id))
      .orderBy(desc(goalActions.createdAt))
      .limit(30),
  ]);
  const parsed = checks.map((row) => GoalCheckSchema.parse(row.data));
  const refs: GoalReference[] = [
    ...links.map((link) => ({
      kind: link.kind as GoalReference['kind'],
      id: link.referenceId,
    })),
    ...parsed.flatMap((check) => [
      ...check.references,
      ...check.evidence.map((item) => item.reference),
    ]),
    ...actions.flatMap((action) => action.references),
  ];
  const available = await resolveGoalReferences(userId, refs);
  const canRead = (ref: GoalReference) =>
    ref.kind === 'note' || available.has(goalReferenceKey(ref));
  return {
    goal,
    links: links.map((link) => {
      const ref = {
        kind: link.kind as GoalReference['kind'],
        id: link.referenceId,
      };
      return {
        ...ref,
        source: link.source as 'manual' | 'ai',
        state: link.state as 'active' | 'rejected',
        reason: canRead(ref)
          ? link.reason
          : 'This source is no longer available.',
        title: available.get(goalReferenceKey(ref))?.title ?? null,
        available: canRead(ref),
        updatedAt: link.updatedAt.toISOString(),
      };
    }),
    checks: parsed.map((check) => ({
      ...check,
      summary: check.references.every(canRead)
        ? check.summary
        : 'Some sources are no longer available. This review is hidden.',
      signal: check.references.every(canRead) ? check.signal : 'unknown',
      evidence: check.evidence.map((item) => ({
        ...item,
        title: available.get(goalReferenceKey(item.reference))?.title ?? null,
        available: canRead(item.reference),
      })),
    })),
    actions: actions.map((action) => {
      const visible = action.references.every(canRead);
      return GoalActionSchema.parse({
        ...action,
        title: visible ? action.title : 'Source unavailable',
        instruction: visible
          ? action.instruction
          : 'Reconnect the source before continuing.',
        resultNoteId: visible ? action.resultNoteId : null,
        resultMarkdown: visible ? action.resultMarkdown : null,
        createdAt: action.createdAt.toISOString(),
        updatedAt: action.updatedAt.toISOString(),
      });
    }),
  };
}

export async function goalTrackingContext(
  userId: string,
  goal: Goal,
  cadence: 'daily' | 'weekly' | 'monthly' | 'yearly' = 'daily',
  now = new Date(),
): Promise<GoalTrackingContext> {
  const detail = await goalDetail(userId, goal);
  const readable = await accessibleProjectIds(userId, 'read');
  const [taskRows, projectRows, habitRows] = await Promise.all([
    db
      .select({ id: tasks.id })
      .from(tasks)
      .where(taskAccessCondition(userId, readable))
      .orderBy(desc(tasks.updatedAt))
      .limit(501),
    readable.length
      ? db
          .select({ id: projects.id })
          .from(projects)
          .where(inArray(projects.id, readable))
          .limit(201)
      : [],
    db
      .select({ id: habits.id })
      .from(habits)
      .where(eq(habits.userId, userId))
      .limit(101),
  ]);
  const direct = detail.links.filter((link) => link.state === 'active');
  const references: GoalReference[] = [
    ...taskRows.slice(0, 500).map((row) => ({ ...row, kind: 'task' as const })),
    ...projectRows
      .slice(0, 200)
      .map((row) => ({ ...row, kind: 'project' as const })),
    ...habitRows
      .slice(0, 100)
      .map((row) => ({ ...row, kind: 'habit' as const })),
    ...direct,
  ];
  const candidates = await resolveGoalReferences(userId, references);
  const linkedProjects = direct
    .filter((ref) => ref.kind === 'project' && ref.available)
    .map((ref) => ref.id);
  // Include every accessible task in a linked project, even outside the discovery window.
  const projectTasks = linkedProjects.length
    ? await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(
          and(
            taskAccessCondition(userId, readable),
            inArray(tasks.projectId, linkedProjects),
          ),
        )
        .limit(2001)
    : [];
  const rejected = new Set(
    detail.links
      .filter((ref) => ref.state === 'rejected')
      .map(goalReferenceKey),
  );
  const resolved = await resolveGoalReferences(
    userId,
    projectTasks
      .slice(0, 2000)
      .filter((ref) => !rejected.has(`task:${ref.id}`))
      .map((ref) => ({ ...ref, kind: 'task' as const })),
  );
  for (const [key, candidate] of resolved) candidates.set(key, candidate);
  const taskIds = [
    ...new Set(
      [
        ...direct
          .filter((ref) => ref.kind === 'task' && ref.available)
          .map((ref) => ref.id),
        ...resolved.values(),
      ].map((ref) => (typeof ref === 'string' ? ref : ref.id)),
    ),
  ];
  const habitIds = direct
    .filter((ref) => ref.kind === 'habit' && ref.available)
    .map((ref) => ref.id);
  const today = studioLocalDate(now, goal.timeframe.timeZone);
  const period = goalPeriod(cadence, today);
  const start = cadence === 'daily' ? shiftStudioDate(today, -6) : period.start;
  const savedChecks =
    cadence === 'daily'
      ? []
      : await db
          .select()
          .from(goalChecks)
          .where(
            and(
              eq(goalChecks.goalId, goal.id),
              sql`${goalChecks.key} like 'daily:%'`,
              sql`${goalChecks.data}->>'end' >= ${start}`,
              sql`${goalChecks.data}->>'start' <= ${period.end}`,
            ),
          )
          .limit(367);
  const history = savedChecks
    .flatMap((row) => GoalCheckSchema.parse(row.data).evidence)
    .filter((item) => !rejected.has(goalReferenceKey(item.reference)));
  const historicalSources = await resolveGoalReferences(
    userId,
    history.map((item) => item.reference),
  );
  const [events, checkIns] = await Promise.all([
    taskIds.length
      ? db
          .select()
          .from(taskEvents)
          .where(
            and(
              inArray(taskEvents.taskId, taskIds),
              gte(taskEvents.createdAt, new Date(shiftStudioDate(start, -1))),
            ),
          )
          .orderBy(desc(taskEvents.createdAt))
          .limit(2001)
      : [],
    habitIds.length
      ? db
          .select()
          .from(habitCheckIns)
          .where(
            and(
              inArray(habitCheckIns.habitId, habitIds),
              gte(habitCheckIns.day, start),
            ),
          )
          .limit(2001)
      : [],
  ]);
  const currentEvidence: GoalEvidence[] = [
    ...events.slice(0, 2000).map((event) => ({
      key: `task:${event.id}`,
      reference: { kind: 'task' as const, id: event.taskId },
      at: event.createdAt.toISOString(),
      kind: taskEvidenceKind(event.type, event.changes),
      title: candidates.get(`task:${event.taskId}`)?.title ?? null,
      available: true,
    })),
    ...checkIns
      .slice(0, 2000)
      .filter((entry) => entry.day <= period.end)
      .map((entry) => ({
        key: `habit:${entry.habitId}:${entry.day}`,
        reference: { kind: 'habit' as const, id: entry.habitId },
        at: entry.checkedAt.toISOString(),
        kind: 'habit_check_in' as const,
        title: candidates.get(`habit:${entry.habitId}`)?.title ?? null,
        available: true,
      })),
  ]
    .filter((item) => {
      const day = studioLocalDate(new Date(item.at), goal.timeframe.timeZone);
      return day >= start && day <= period.end && day >= goal.timeframe.start;
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  const evidence = [
    ...new Map(
      [
        ...history.map((item) => ({
          ...item,
          title:
            historicalSources.get(goalReferenceKey(item.reference))?.title ??
            null,
          available:
            item.reference.kind === 'note' ||
            historicalSources.has(goalReferenceKey(item.reference)),
        })),
        ...currentEvidence,
      ].map((item) => [item.key, item]),
    ).values(),
  ]
    .filter((item) => {
      const day = studioLocalDate(new Date(item.at), goal.timeframe.timeZone);
      return day >= start && day <= period.end;
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  return {
    detail,
    candidates: [...candidates.values()],
    evidence,
    complete:
      projectTasks.length <= 2000 &&
      events.length <= 2000 &&
      checkIns.length <= 2000 &&
      evidence.every((item) => item.available) &&
      direct.every((ref) => ref.available),
  };
}

/** Expired drafts never resume silently on another computer. A person may approve a retry. */
export async function expireGoalActions(userId: string) {
  await db.execute(sql`UPDATE goal_actions SET status = 'failed', error = 'The computer stopped before finishing. Review and approve a retry.', updated_at = now()
    WHERE goal_id IN (SELECT id FROM goals WHERE user_id = ${userId}::uuid)
      AND status = 'running' AND claimed_at < now() - interval '15 minutes'`);
}

function taskEvidenceKind(
  type: string,
  changes: unknown,
): GoalEvidence['kind'] {
  const status = Array.isArray(changes)
    ? changes.find((item) => item.field === 'status')
    : undefined;
  if (type === 'completed' || status?.to === 'completed')
    return 'task_completed';
  if (status?.from === 'completed') return 'task_reopened';
  if (status?.to === 'in_progress') return 'task_started';
  return 'task_changed';
}
