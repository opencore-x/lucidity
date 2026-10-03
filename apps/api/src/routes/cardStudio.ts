import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import {
  and,
  or,
  eq,
  gte,
  lt,
  desc,
  asc,
  inArray,
  isNull,
  sql,
  cardPreferences,
  cardSyncReceipts,
  habits,
  habitCheckIns,
  focusSessions,
  tasks,
  projects,
} from '@lucidity/db';
import {
  CardPreferenceChangeSchema,
  CardPreferencesSchema,
  DEFAULT_CARD_PREFERENCES,
  HabitInputSchema,
  StudioDateSchema,
  changeCardPreferences,
  focusElapsed,
  studioLocalDate,
  studioWeek,
  shiftStudioDate,
  StudioOperationSchema,
  StudioAcknowledgmentSchema,
  buildHabitHistory,
  type CardPreferences,
} from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds, taskAccessCondition, assertTaskAccess } from '../lib/authz.js';
import { badRequestError, createError, notFoundError } from '../lib/errors.js';

const router = new Hono();
// Older mobile builds reject unknown card IDs. Preserve the canonical preferences
// while sending only cards the requesting build can render, including retry receipts.
function visiblePreferences(c: Context, config: CardPreferences) {
  const hidden = new Set<string>();
  if (c.req.query('habitContributions') !== '1') hidden.add('habit-contributions');
  if (c.req.query('goals') !== '1') hidden.add('goals');
  return {
    ...config,
    order: config.order.filter((id) => !hidden.has(id)),
    styles: Object.fromEntries(
      Object.entries(config.styles).filter(([id]) => !hidden.has(id)),
    ),
  };
}
router.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
});
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw badRequestError('Please check the card settings and try again.');
  return parsed.data;
}
function zone(value: string | undefined) {
  const timeZone = value ?? 'UTC';
  try {
    studioLocalDate(new Date(), timeZone);
  } catch {
    throw badRequestError('Unknown time zone.');
  }
  return timeZone;
}
async function preferences(userId: string) {
  await db
    .insert(cardPreferences)
    .values({ userId, config: DEFAULT_CARD_PREFERENCES })
    .onConflictDoNothing();
  const [row] = await db.select().from(cardPreferences).where(eq(cardPreferences.userId, userId));
  return { ...row!, config: CardPreferencesSchema.parse(row!.config) };
}
const activeCondition = (userId: string) =>
  and(eq(focusSessions.userId, userId), inArray(focusSessions.status, ['running', 'paused']));

/** Finish against the server clock, including sessions whose phone was asleep at the deadline. */
async function settleFocus(userId: string) {
  await db
    .update(focusSessions)
    .set({
      status: 'completed',
      elapsedSeconds: sql`${focusSessions.durationSeconds}`,
      endedAt: sql`${focusSessions.resumedAt} + (${focusSessions.durationSeconds} - ${focusSessions.elapsedSeconds}) * interval '1 second'`,
      resumedAt: null,
      revision: sql`${focusSessions.revision} + 1`,
    })
    .where(
      and(
        eq(focusSessions.userId, userId),
        eq(focusSessions.status, 'running'),
        sql`${focusSessions.resumedAt} + (${focusSessions.durationSeconds} - ${focusSessions.elapsedSeconds}) * interval '1 second' <= now()`
      )
    );
}

router.get('/', async (c) => {
  const user = await getCurrentUser(c);
  const today = studioLocalDate(new Date(), zone(c.req.query('timeZone')));
  await settleFocus(user.id);
  const [prefs, userHabits, checkIns, active, history] = await Promise.all([
    preferences(user.id),
    db.select().from(habits).where(eq(habits.userId, user.id)).orderBy(asc(habits.createdAt)),
    db
      .select({ habitId: habitCheckIns.habitId, day: habitCheckIns.day })
      .from(habitCheckIns)
      .innerJoin(habits, eq(habits.id, habitCheckIns.habitId))
      .where(and(eq(habits.userId, user.id), lt(habitCheckIns.day, shiftStudioDate(today, 1)))),
    db.select().from(focusSessions).where(activeCondition(user.id)).limit(1),
    db
      .select()
      .from(focusSessions)
      .where(
        and(
          eq(focusSessions.userId, user.id),
          inArray(focusSessions.status, ['completed', 'ended'])
        )
      )
      .orderBy(desc(focusSessions.startedAt))
      .limit(30),
  ]);
  const daysByHabit = new Map<string, string[]>();
  for (const check of checkIns) {
    const days = daysByHabit.get(check.habitId) ?? [];
    days.push(check.day);
    daysByHabit.set(check.habitId, days);
  }
  return c.json({
    revision: prefs.revision,
    preferences: visiblePreferences(c, prefs.config),
    today,
    habits: userHabits.map(({ userId: _user, ...habit }) => ({
      ...habit,
      // Keep Daily rhythm's 90-day contract. The new card gets a bounded lifetime summary.
      days: (daysByHabit.get(habit.id) ?? [])
        .filter((day) => day >= shiftStudioDate(today, -89))
        .sort(),
      history: buildHabitHistory(daysByHabit.get(habit.id) ?? [], today),
    })),
    focus: { active: active[0] ?? null, history },
    refreshedAt: new Date().toISOString(),
  });
});

/** Each effect and its receipt commit in one SQL statement, on both Neon and local Postgres. */
router.post('/sync', async (c) => {
  const user = await getCurrentUser(c);
  const operation = parse(StudioOperationSchema, await c.req.json());
  const command = operation.command;
  for (let attempt = 0; attempt < 8; attempt++) {
    const [receipt] = await db
      .select()
      .from(cardSyncReceipts)
      .where(
        and(eq(cardSyncReceipts.userId, user.id), eq(cardSyncReceipts.operationId, operation.id))
      );
    if (receipt) {
      // JSONB key order is not significant; compare normalized parsed commands.
      const previous = StudioOperationSchema.parse({
        ...operation,
        command: receipt.command,
      });
      if (JSON.stringify(previous.command) !== JSON.stringify(command))
        throw createError(
          'OPERATION_REUSED',
          'This change has already been used. Please try again.',
          422
        );
      const ack = StudioAcknowledgmentSchema.parse(receipt.acknowledgment);
      return c.json({ ...ack, preferences: visiblePreferences(c, ack.preferences) });
    }
    if (command.type === 'check-in') {
      const today = studioLocalDate(new Date(), zone(command.timeZone));
      if (command.day > today || command.day < shiftStudioDate(today, -89))
        throw badRequestError('Choose a day within the last 90 days.');
      const [habit] = await db
        .select({ id: habits.id })
        .from(habits)
        .where(and(eq(habits.id, command.habitId), eq(habits.userId, user.id)));
      if (!habit) throw notFoundError('Habit not found.');
    }
    const current = await preferences(user.id);
    const config =
      command.type === 'preferences'
        ? command.changes.reduce(changeCardPreferences, current.config)
        : current.config;
    const acknowledgment = {
      id: operation.id,
      revision: current.revision + 1,
      preferences: config,
    };
    const check = command.type === 'check-in' ? command : null;
    const effect = !check
      ? sql``
      : check.checked
        ? sql`, effect AS (
      INSERT INTO habit_check_ins (habit_id, day)
      SELECT ${check.habitId}::uuid, ${check.day}::date FROM acquired
      ON CONFLICT (habit_id, day) DO NOTHING
    )`
        : sql`, effect AS (
      DELETE FROM habit_check_ins WHERE habit_id = ${check.habitId}::uuid
        AND day = ${check.day}::date AND EXISTS (SELECT 1 FROM acquired)
    )`;
    const result = await db.execute(sql`
      WITH acquired AS (
        UPDATE card_preferences SET config = ${JSON.stringify(config)}::jsonb,
          revision = revision + 1, updated_at = now()
        WHERE user_id = ${user.id}::uuid AND revision = ${current.revision}
          AND NOT EXISTS (SELECT 1 FROM card_sync_receipts
            WHERE user_id = ${user.id}::uuid AND operation_id = ${operation.id}::uuid)
        RETURNING user_id
      ) ${effect}
      INSERT INTO card_sync_receipts (user_id, operation_id, command, acknowledgment)
      SELECT user_id, ${operation.id}::uuid, ${JSON.stringify(command)}::jsonb,
        ${JSON.stringify(acknowledgment)}::jsonb FROM acquired
      RETURNING operation_id
    `);
    if (result.rows.length)
      return c.json({
        ...acknowledgment,
        preferences: visiblePreferences(c, acknowledgment.preferences),
      });
  }
  throw createError('CONFLICT', 'Your cards changed on another device. Retrying shortly.', 409);
});

router.patch('/preferences', async (c) => {
  const user = await getCurrentUser(c);
  const change = parse(CardPreferenceChangeSchema, await c.req.json());
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await preferences(user.id);
    const config = changeCardPreferences(current.config, change);
    const [updated] = await db
      .update(cardPreferences)
      .set({ config, revision: current.revision + 1, updatedAt: new Date() })
      .where(
        and(eq(cardPreferences.userId, user.id), eq(cardPreferences.revision, current.revision))
      )
      .returning();
    if (updated) return c.json(visiblePreferences(c, config));
  }
  throw createError('CONFLICT', 'Your cards changed on another device. Please try again.', 409);
});

router.post('/habits', async (c) => {
  const user = await getCurrentUser(c);
  const input = parse(HabitInputSchema, await c.req.json());
  const [habit] = await db
    .insert(habits)
    .values({ id: uuidv7(), userId: user.id, ...input })
    .returning();
  return c.json(habit, 201);
});
router.patch('/habits/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = parse(z.string().uuid(), c.req.param('id'));
  const input = parse(
    HabitInputSchema.partial().extend({
      // Creation's default must not erase a goal when only the colour/name is patched.
      goal: HabitInputSchema.shape.goal.removeDefault().optional(),
      archived: z.boolean().optional(),
    }),
    await c.req.json()
  );
  const [habit] = await db
    .update(habits)
    .set({ ...input, updatedAt: new Date() })
    .where(and(eq(habits.id, id), eq(habits.userId, user.id)))
    .returning();
  if (!habit) throw notFoundError('Habit not found.');
  return c.json(habit);
});
router.put('/habits/:id/check-in', async (c) => {
  const user = await getCurrentUser(c);
  const id = parse(z.string().uuid(), c.req.param('id'));
  const input = parse(
    z.object({
      day: StudioDateSchema,
      checked: z.boolean(),
      timeZone: z.string(),
    }),
    await c.req.json()
  );
  const today = studioLocalDate(new Date(), zone(input.timeZone));
  if (input.day > today || input.day < shiftStudioDate(today, -89))
    throw badRequestError('Choose a day within the last 90 days.');
  const [habit] = await db
    .select()
    .from(habits)
    .where(and(eq(habits.id, id), eq(habits.userId, user.id)));
  if (!habit) throw notFoundError('Habit not found.');
  if (input.checked)
    await db.insert(habitCheckIns).values({ habitId: id, day: input.day }).onConflictDoNothing();
  else
    await db
      .delete(habitCheckIns)
      .where(and(eq(habitCheckIns.habitId, id), eq(habitCheckIns.day, input.day)));
  return c.body(null, 204);
});

router.post('/focus', async (c) => {
  const user = await getCurrentUser(c);
  const input = parse(
    z.object({
      id: z.string().uuid(),
      minutes: z.union([z.literal(25), z.literal(50)]),
      taskId: z.string().uuid().nullable().default(null),
    }),
    await c.req.json()
  );
  let taskTitle: string | null = null;
  if (input.taskId) {
    const [task] = await db.select().from(tasks).where(eq(tasks.id, input.taskId));
    if (!task) throw notFoundError('Task not found.');
    await assertTaskAccess(user.id, task, 'read');
    taskTitle = task.title.slice(0, 500);
  }
  await settleFocus(user.id);
  const [inserted] = await db
    .insert(focusSessions)
    .values({
      id: input.id,
      userId: user.id,
      taskId: input.taskId,
      taskTitle,
      durationSeconds: input.minutes * 60,
      resumedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  if (inserted) return c.json(inserted, 201);
  const [existing] = await db
    .select()
    .from(focusSessions)
    .where(and(eq(focusSessions.id, input.id), eq(focusSessions.userId, user.id)));
  if (existing) return c.json(existing);
  throw createError(
    'FOCUS_ACTIVE',
    'A focus session is already active. Refresh to resume it.',
    409
  );
});
router.patch('/focus/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = parse(z.string().uuid(), c.req.param('id'));
  const { action } = parse(
    z.object({ action: z.enum(['pause', 'resume', 'end']) }),
    await c.req.json()
  );
  await settleFocus(user.id);
  for (let attempt = 0; attempt < 5; attempt++) {
    const [session] = await db
      .select()
      .from(focusSessions)
      .where(and(eq(focusSessions.id, id), eq(focusSessions.userId, user.id)));
    if (!session) throw notFoundError('Focus session not found.');
    if (
      session.endedAt ||
      (action === 'pause' && session.status === 'paused') ||
      (action === 'resume' && session.status === 'running')
    )
      return c.json(session);
    const now = new Date();
    const elapsedSeconds = focusElapsed(
      { ...session, resumedAt: session.resumedAt?.toISOString() ?? null },
      now.getTime()
    );
    const complete = elapsedSeconds >= session.durationSeconds;
    const status = complete
      ? 'completed'
      : action === 'end'
        ? 'ended'
        : action === 'pause'
          ? 'paused'
          : 'running';
    const [updated] = await db
      .update(focusSessions)
      .set({
        elapsedSeconds,
        status,
        resumedAt: status === 'running' ? now : null,
        endedAt: status === 'ended' || complete ? now : null,
        revision: session.revision + 1,
      })
      .where(
        and(
          eq(focusSessions.id, id),
          eq(focusSessions.userId, user.id),
          eq(focusSessions.revision, session.revision)
        )
      )
      .returning();
    if (updated) return c.json(updated);
  }
  throw createError('CONFLICT', 'This session changed on another device. Please try again.', 409);
});

router.get('/weekly', async (c) => {
  const user = await getCurrentUser(c);
  const timeZone = zone(c.req.query('timeZone'));
  const weekOffset = parse(z.coerce.number().int().min(-52).max(0), c.req.query('week') ?? 0);
  const offset = parse(z.coerce.number().int().min(0).max(100000), c.req.query('offset') ?? 0);
  const week = studioWeek(studioLocalDate(new Date(), timeZone), weekOffset);
  const access = await accessibleProjectIds(user.id, 'read');
  // completed_at is a timestamp without time zone; existing task writes store UTC.
  const localDay = sql<string>`to_char((${tasks.completedAt} AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}, 'YYYY-MM-DD')`;
  const scope = and(
    taskAccessCondition(user.id, access),
    eq(tasks.status, 'completed'),
    or(eq(tasks.assigneeId, user.id), and(isNull(tasks.assigneeId), eq(tasks.userId, user.id))),
    gte(localDay, week.start),
    lt(localDay, week.end)
  );
  const [daily, grouped, completed] = await Promise.all([
    db
      .select({ date: localDay, count: sql<number>`count(*)::int` })
      .from(tasks)
      .where(scope)
      .groupBy(sql`1`),
    db
      .select({
        id: tasks.projectId,
        name: sql<string>`coalesce(${projects.name}, 'Personal')`,
        count: sql<number>`count(*)::int`,
      })
      .from(tasks)
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .where(scope)
      .groupBy(tasks.projectId, projects.name)
      .orderBy(desc(sql`count(*)`)),
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        completedAt: tasks.completedAt,
      })
      .from(tasks)
      .where(scope)
      .orderBy(desc(tasks.completedAt), asc(tasks.id))
      .limit(51)
      .offset(offset),
  ]);
  return c.json({
    start: week.start,
    end: week.end,
    total: daily.reduce((sum, day) => sum + day.count, 0),
    days: week.days.map((date) => ({
      date,
      count: daily.find((day) => day.date === date)?.count ?? 0,
    })),
    projects: grouped,
    tasks: completed.slice(0, 50),
    nextOffset: completed.length > 50 ? offset + 50 : null,
    refreshedAt: new Date().toISOString(),
  });
});

export default router;
