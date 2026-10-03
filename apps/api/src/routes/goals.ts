import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import {
  goals,
  goalLinks,
  goalActions,
  eq,
  and,
  desc,
  sql,
} from '@lucidity/db';
import {
  SaveGoalSchema,
  GoalLinkInputSchema,
  RecordGoalCheckSchema,
  GoalSchema,
  goalReferenceKey,
  goalPeriod,
  studioLocalDate,
  shiftStudioDate,
  dueGoalPeriods,
  type GoalCheck,
} from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { createError, badRequestError } from '../lib/errors.js';
import {
  ownedGoal,
  goalDetail,
  goalTrackingContext,
  resolveGoalReferences,
  expireGoalActions,
} from '../lib/goals.js';

const router = new Hono();
router.use('*', bodyLimit({ maxSize: 64_000 }));
const conflict = () =>
  createError(
    'GOAL_CONFLICT',
    'This goal changed. Reload it before continuing.',
    409,
  );
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw badRequestError('Check the goal and its dates.');
  return result.data;
}
const validId = (id: string) => parse(z.uuid(), id);

router.get('/', async (c) => {
  const user = await getCurrentUser(c);
  await expireGoalActions(user.id);
  const rows = await db
    .select()
    .from(goals)
    .where(eq(goals.userId, user.id))
    .orderBy(desc(goals.createdAt));
  const details = await Promise.all(
    rows.map((row) =>
      goalDetail(
        user.id,
        GoalSchema.parse({
          ...row,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        }),
      ),
    ),
  );
  return c.json({ goals: details, refreshedAt: new Date().toISOString() });
});

router.put('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const input = parse(SaveGoalSchema, await c.req.json().catch(() => null));
  if (input.id !== validId(c.req.param('id')))
    throw badRequestError('Goal ID does not match.');
  const { id, revision, ...values } = input;
  if (revision === 0) {
    const [created] = await db
      .insert(goals)
      .values({ id, userId: user.id, ...values })
      .onConflictDoNothing()
      .returning();
    if (!created) {
      const existing = await ownedGoal(user.id, id);
      if (
        existing.revision !== 1 ||
        JSON.stringify(SaveGoalSchema.parse({ ...existing, revision: 0 })) !==
          JSON.stringify(input)
      )
        throw conflict();
    }
  } else {
    const rows = await db
      .update(goals)
      .set({ ...values, revision: revision + 1, updatedAt: new Date() })
      .where(
        and(
          eq(goals.id, id),
          eq(goals.userId, user.id),
          eq(goals.revision, revision),
        ),
      )
      .returning();
    if (!rows.length) throw conflict();
    // Pausing or ending a goal cancels waiting work; completion also checks the parent atomically.
    if (values.status !== 'active' || !values.tracking)
      await db.execute(sql`UPDATE goal_actions
      SET status = 'cancelled', updated_at = now() WHERE goal_id = ${id}::uuid AND status IN ('proposed', 'approved', 'running')`);
  }
  return c.json(await goalDetail(user.id, await ownedGoal(user.id, id)));
});

router.get('/:id/context', async (c) => {
  const user = await getCurrentUser(c);
  const goal = await ownedGoal(user.id, validId(c.req.param('id')));
  const cadence = parse(
    z.enum(['daily', 'weekly', 'monthly', 'yearly']),
    c.req.query('cadence') ?? 'daily',
  );
  return c.json(await goalTrackingContext(user.id, goal, cadence));
});

router.put('/:id/links', async (c) => {
  const user = await getCurrentUser(c);
  const goal = await ownedGoal(user.id, validId(c.req.param('id')));
  const input = parse(
    GoalLinkInputSchema.extend({ revision: z.number().int().positive() }),
    await c.req.json().catch(() => null),
  );
  const resolved = await resolveGoalReferences(user.id, [input]);
  if (
    input.state === 'active' &&
    input.kind !== 'note' &&
    !resolved.has(goalReferenceKey(input))
  )
    throw badRequestError('That source is not available.');
  const [old] = await db
    .select()
    .from(goalLinks)
    .where(
      and(
        eq(goalLinks.goalId, goal.id),
        eq(goalLinks.kind, input.kind),
        eq(goalLinks.referenceId, input.id),
      ),
    );
  // Rejected links are tombstones. AI cannot undo one, or replace a person's explanation.
  if (input.source === 'ai' && old)
    return c.json(await goalDetail(user.id, goal));
  const reason =
    input.kind === 'note'
      ? input.source === 'ai'
        ? 'Lucid found a related note in your vault.'
        : 'Linked from your private vault.'
      : input.reason;
  const result = await db.execute(sql`WITH changed AS (
      UPDATE goals SET revision = revision + 1, updated_at = now()
      WHERE id = ${goal.id}::uuid AND user_id = ${user.id}::uuid AND revision = ${input.revision}
        AND (${input.source} <> 'ai' OR (status = 'active' AND tracking)) RETURNING id
    ) INSERT INTO goal_links (goal_id, kind, reference_id, source, reason, state)
      SELECT id, ${input.kind}, ${input.id}::uuid, ${input.source}, ${reason}, ${input.state} FROM changed
      ON CONFLICT (goal_id, kind, reference_id) DO UPDATE SET source = excluded.source, reason = excluded.reason,
        state = excluded.state, updated_at = now() WHERE ${input.source} <> 'ai' RETURNING goal_id`);
  if (!(result as unknown as { rows: unknown[] }).rows.length) throw conflict();
  return c.json(await goalDetail(user.id, await ownedGoal(user.id, goal.id)));
});

router.post('/:id/checks', async (c) => {
  const user = await getCurrentUser(c);
  const goal = await ownedGoal(user.id, validId(c.req.param('id')));
  const input = parse(
    RecordGoalCheckSchema,
    await c.req.json().catch(() => null),
  );
  const now = new Date();
  const context = await goalTrackingContext(user.id, goal, input.cadence, now);
  const period = goalPeriod(
    input.cadence,
    studioLocalDate(now, goal.timeframe.timeZone),
  );
  if (context.detail.checks.some((check) => check.key === period.key))
    return c.json(context.detail);
  if (
    goal.revision !== input.revision ||
    !dueGoalPeriods(goal, context.detail.checks, now).some(
      (due) => due.key === period.key,
    )
  )
    throw conflict();
  const links = context.detail.links.filter((link) => link.state === 'active');
  const notes = links.filter((link) => link.kind === 'note');
  const start =
    input.cadence === 'daily'
      ? shiftStudioDate(period.start, -6)
      : period.start;
  const noteEvidence = input.noteObservations
    .filter(
      (note) =>
        notes.some((link) => link.id === note.id) &&
        note.at <= now.toISOString() &&
        studioLocalDate(new Date(note.at), goal.timeframe.timeZone) >= start &&
        studioLocalDate(new Date(note.at), goal.timeframe.timeZone) <=
          period.end,
    )
    .map((note) => ({
      key: `note:${note.id}:${note.at}`,
      reference: { kind: 'note' as const, id: note.id },
      at: note.at,
      kind: 'note_changed' as const,
      title: null,
      available: input.notesAvailable,
    }));
  const evidence = [
    ...new Map(
      [...context.evidence, ...noteEvidence].map((item) => [item.key, item]),
    ).values(),
  ];
  const complete =
    context.complete &&
    (!notes.length || input.notesAvailable) &&
    links.length > 0;
  // A reopened task cancels its earlier completion in this period's assessment.
  const taskStates = new Map<string, string>();
  for (const item of [...evidence].sort((a, b) => b.at.localeCompare(a.at))) {
    if (
      ['task_completed', 'task_started', 'task_reopened'].includes(item.kind) &&
      !taskStates.has(item.reference.id)
    )
      taskStates.set(item.reference.id, item.kind);
  }
  const moving =
    evidence.some((item) => item.kind === 'habit_check_in') ||
    [...taskStates.values()].some(
      (state) => state === 'task_completed' || state === 'task_started',
    );
  const projectIds = new Set(
    links.filter((link) => link.kind === 'project').map((link) => link.id),
  );
  const rejected = new Set(
    context.detail.links
      .filter((link) => link.state === 'rejected')
      .map(goalReferenceKey),
  );
  const projectSources = context.candidates.filter(
    (candidate) =>
      candidate.projectId &&
      projectIds.has(candidate.projectId) &&
      !rejected.has(goalReferenceKey(candidate)),
  );
  const references = [
    ...new Map(
      [
        ...links,
        ...projectSources,
        ...evidence.map((item) => item.reference),
      ].map((ref) => [goalReferenceKey(ref), { kind: ref.kind, id: ref.id }]),
    ).values(),
  ];
  const data: GoalCheck = {
    ...period,
    start: input.cadence === 'daily' ? start : period.start,
    cadence: input.cadence,
    checkedAt: now.toISOString(),
    signal: !complete ? 'unknown' : moving ? 'moving' : 'quiet',
    summary: !complete
      ? 'Some context is missing. There is not enough evidence to judge progress yet.'
      : input.summary,
    evidence: evidence.map((item) => ({ ...item, title: null })),
    references,
    timeframe: goal.timeframe,
  };
  const help =
    complete && input.cadence === 'daily' && !moving ? input.help : null;
  if (
    help &&
    !help.references.every((ref) =>
      references.some(
        (linked) => goalReferenceKey(linked) === goalReferenceKey(ref),
      ),
    )
  )
    throw badRequestError(
      'Draft help must use the goal’s linked, available context.',
    );
  // One check and at most one proposed action per period, atomically. Two computers can race safely.
  const result = await db.execute(sql`WITH eligible AS (
      SELECT id FROM goals WHERE id = ${goal.id}::uuid AND user_id = ${user.id}::uuid
        AND revision = ${input.revision} AND status = 'active' AND tracking FOR UPDATE
    ), saved AS (
      INSERT INTO goal_checks (goal_id, key, data)
      SELECT id, ${period.key}, ${JSON.stringify(data)}::jsonb FROM eligible
      ON CONFLICT DO NOTHING RETURNING goal_id
    ), proposed AS (
      INSERT INTO goal_actions (id, goal_id, key, title, instruction, "references")
      SELECT ${uuidv7()}::uuid, goal_id, ${period.key}, ${help?.title ?? ''}, ${help?.instruction ?? ''}, ${JSON.stringify(help?.references ?? [])}::jsonb FROM saved
      WHERE ${!!help} AND NOT EXISTS (SELECT 1 FROM goal_actions WHERE goal_id = ${goal.id}::uuid
        AND (status IN ('proposed', 'approved', 'running') OR created_at > now() - interval '7 days'))
      ON CONFLICT DO NOTHING RETURNING id
    ) SELECT goal_id FROM saved`);
  if (!(result as unknown as { rows: unknown[] }).rows.length) {
    const latest = await goalDetail(user.id, await ownedGoal(user.id, goal.id));
    if (!latest.checks.some((check) => check.key === period.key))
      throw conflict();
    return c.json(latest);
  }
  return c.json(await goalDetail(user.id, goal));
});

const ActionDecisionSchema = z.object({
  decision: z.enum(['approve', 'cancel']),
  expectedUpdatedAt: z.iso.datetime(),
});
router.post('/:id/actions/:actionId/decision', async (c) => {
  const user = await getCurrentUser(c);
  const goal = await ownedGoal(user.id, validId(c.req.param('id')));
  const actionId = validId(c.req.param('actionId'));
  const input = parse(
    ActionDecisionSchema,
    await c.req.json().catch(() => null),
  );
  const action = (await goalDetail(user.id, goal)).actions.find(
    (row) => row.id === actionId,
  );
  if (!action) throw badRequestError('Action not found.');
  if (input.decision === 'approve') {
    const readable = await resolveGoalReferences(user.id, action.references);
    if (
      goal.status !== 'active' ||
      !goal.tracking ||
      action.references.some(
        (ref) => ref.kind !== 'note' && !readable.has(goalReferenceKey(ref)),
      )
    )
      throw conflict();
  }
  const result =
    await db.execute(sql`WITH eligible AS (SELECT id FROM goals WHERE id = ${goal.id}::uuid AND user_id = ${user.id}::uuid FOR UPDATE) UPDATE goal_actions SET status = ${input.decision === 'approve' ? 'approved' : 'cancelled'},
    error = NULL, claim_token = NULL, claimed_at = NULL, updated_at = now()
    WHERE id = ${actionId}::uuid AND goal_id IN (SELECT id FROM eligible)
      AND date_trunc('milliseconds', updated_at) = ${input.expectedUpdatedAt}::timestamptz
      AND status IN ${input.decision === 'approve' ? sql`('proposed', 'failed')` : sql`('proposed', 'approved', 'running', 'failed')`}
      AND (${input.decision} <> 'approve' OR EXISTS (SELECT 1 FROM goals WHERE id = ${goal.id}::uuid AND status = 'active' AND tracking)) RETURNING id`);
  if (!(result as unknown as { rows: unknown[] }).rows.length) throw conflict();
  return c.json(await goalDetail(user.id, goal));
});

router.post('/:id/actions/:actionId/claim', async (c) => {
  const user = await getCurrentUser(c);
  const goal = await ownedGoal(user.id, validId(c.req.param('id')));
  const id = validId(c.req.param('actionId'));
  const input = parse(
    z.object({ token: z.uuid() }),
    await c.req.json().catch(() => null),
  );
  const [action] = await db
    .select()
    .from(goalActions)
    .where(and(eq(goalActions.goalId, goal.id), eq(goalActions.id, id)));
  if (!action) throw badRequestError('Action not found.');
  const readable = await resolveGoalReferences(user.id, action.references);
  if (
    action.references.some(
      (ref) => ref.kind !== 'note' && !readable.has(goalReferenceKey(ref)),
    )
  )
    throw conflict();
  const result =
    await db.execute(sql`WITH eligible AS (SELECT id FROM goals WHERE id = ${goal.id}::uuid AND user_id = ${user.id}::uuid FOR UPDATE) UPDATE goal_actions SET status = 'running', claim_token = ${input.token}::uuid,
    claimed_at = now(), updated_at = now() WHERE id = ${id}::uuid AND goal_id IN (SELECT id FROM eligible) AND status = 'approved'
    AND EXISTS (SELECT 1 FROM goals WHERE id = ${goal.id}::uuid AND status = 'active' AND tracking) RETURNING id`);
  if (!(result as unknown as { rows: unknown[] }).rows.length) throw conflict();
  return c.json({
    action: (await goalDetail(user.id, goal)).actions.find(
      (row) => row.id === id,
    ),
    sources: [...readable.values()],
  });
});

router.post('/:id/actions/:actionId/finish', async (c) => {
  const user = await getCurrentUser(c);
  const goal = await ownedGoal(user.id, validId(c.req.param('id')));
  const id = validId(c.req.param('actionId'));
  const input = parse(
    z.object({
      token: z.uuid(),
      markdown: z.string().trim().min(1).max(20_000).optional(),
      noteId: z.uuid().optional(),
      failed: z.boolean().default(false),
    }),
    await c.req.json().catch(() => null),
  );
  if (!input.failed && !input.markdown && !input.noteId)
    throw badRequestError('The draft is empty.');
  const [action] = await db
    .select()
    .from(goalActions)
    .where(and(eq(goalActions.goalId, goal.id), eq(goalActions.id, id)));
  if (!action) throw badRequestError('Action not found.');
  const privateDraft = action.references.some((ref) => ref.kind === 'note');
  if (
    !input.failed &&
    (privateDraft
      ? input.noteId !== action.id || !!input.markdown
      : !input.markdown || !!input.noteId)
  )
    throw badRequestError(
      'A draft using private notes must stay in the vault.',
    );
  const readable = await resolveGoalReferences(user.id, action.references);
  if (
    action.references.some(
      (ref) => ref.kind !== 'note' && !readable.has(goalReferenceKey(ref)),
    )
  )
    throw conflict();
  const result =
    await db.execute(sql`WITH eligible AS (SELECT id FROM goals WHERE id = ${goal.id}::uuid AND user_id = ${user.id}::uuid FOR UPDATE) UPDATE goal_actions SET status = ${input.failed ? 'failed' : 'completed'},
    result_markdown = ${input.failed ? null : (input.markdown ?? null)}, result_note_id = ${input.failed ? null : (input.noteId ?? null)}::uuid, error = ${input.failed ? 'The draft could not be finished. Review and approve a retry.' : null}, updated_at = now()
    WHERE id = ${id}::uuid AND goal_id IN (SELECT id FROM eligible) AND status = 'running' AND claim_token = ${input.token}::uuid
      AND claimed_at > now() - interval '15 minutes'
      AND EXISTS (SELECT 1 FROM goals WHERE id = ${goal.id}::uuid AND status = 'active' AND tracking) RETURNING id`);
  if (!(result as unknown as { rows: unknown[] }).rows.length) {
    // A lost response may retry; only the same claim and same exact result are idempotent.
    if (
      !(
        action.claimToken === input.token &&
        action.status === 'completed' &&
        action.resultMarkdown === (input.markdown ?? null) &&
        action.resultNoteId === (input.noteId ?? null) &&
        !input.failed
      )
    )
      throw conflict();
  }
  return c.json(await goalDetail(user.id, goal));
});

export default router;
