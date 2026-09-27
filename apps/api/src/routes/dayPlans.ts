import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { dayPlans, tasks, taskOccurrences, eq, and, desc, inArray, lte, sql } from '@lucidity/db';
import { PlanDateSchema, SaveDayPlanSchema, planItemKey, type DayPlanResponse } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds, taskAccessCondition } from '../lib/authz.js';
import { hydrateDayPlans } from '../lib/dayPlans.js';
import { taskActor, withTaskActor } from '../lib/taskActivity.js';

const router = new Hono();
router.use('*', bodyLimit({ maxSize: 64_000 }));

router.get('/:date', async (c) => {
  const user = await getCurrentUser(c);
  const date = PlanDateSchema.safeParse(c.req.param('date'));
  if (!date.success) return c.json({ error: 'Choose a valid planning date.' }, 400);
  const rows = await db.select().from(dayPlans)
    .where(and(eq(dayPlans.userId, user.id), lte(dayPlans.date, date.data)))
    .orderBy(desc(dayPlans.date)).limit(2);
  const plans = await hydrateDayPlans(user.id, rows);
  return c.json({ plan: plans.find((plan) => plan.date === date.data) ?? null,
    previous: plans.find((plan) => plan.date < date.data) ?? null } satisfies DayPlanResponse);
});

router.put('/:date', async (c) => {
  const user = await getCurrentUser(c);
  const date = PlanDateSchema.safeParse(c.req.param('date'));
  const parsed = SaveDayPlanSchema.safeParse(await c.req.json().catch(() => null));
  if (!date.success || !parsed.success) return c.json({ error: 'Check the date, task titles and main focus.' }, 400);
  const input = parsed.data;
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const [current] = await db.select().from(dayPlans).where(and(eq(dayPlans.userId, user.id), eq(dayPlans.date, date.data)));
  const retry = current?.mutationId === input.mutationId && current.requestHash === hash;

  if (!retry) {
    if ((current?.revision ?? 0) !== input.revision || current?.mutationId === input.mutationId)
      return c.json({ error: 'This plan changed on another device. Reload it before saving.', code: 'PLAN_CONFLICT' }, 409);
    const links = input.items.filter((item) => item.kind === 'task');
    const readable = await accessibleProjectIds(user.id, 'read');
    const rows = links.length ? await db.select().from(tasks)
      .where(and(taskAccessCondition(user.id, readable), inArray(tasks.id, links.map((item) => item.taskId)))) : [];
    const oldLinks = new Set(current?.items.map(planItemKey));
    const occurrenceIds = links.flatMap((item) => item.occurrenceId ? [item.occurrenceId] : []);
    const occurrences = occurrenceIds.length ? await db.select().from(taskOccurrences)
      .where(inArray(taskOccurrences.id, occurrenceIds)) : [];
    for (const link of links) {
      const row = rows.find((task) => task.id === link.taskId);
      // Keep/remove an unavailable historical link, but never introduce one.
      if (!row && oldLinks.has(planItemKey(link))) continue;
      if (!row) return c.json({ error: 'A selected task is no longer available. Remove it or choose another.' }, 400);
      if (link.occurrenceId) {
        if (!occurrences.some((o) => o.id === link.occurrenceId && o.taskId === link.taskId))
          return c.json({ error: 'That repeat no longer exists. Choose the task again.' }, 400);
      } else if (row.recurringFrequency && !oldLinks.has(planItemKey(link))) {
        return c.json({ error: 'Choose a specific repeat of this task.' }, 400);
      }
    }
  }

  const result = await withTaskActor(taskActor(c, user.id), (database) => database.execute(sql`
    SELECT save_day_plan(${user.id}::uuid, ${date.data}::date, ${input.timeZone}, ${input.revision},
      ${input.mutationId}::uuid, ${hash}, ${JSON.stringify(input.items)}::jsonb) AS result`));
  const outcome = (result as unknown as { rows: { result: string }[] }).rows[0]?.result;
  if (outcome !== 'saved') return c.json({ error: outcome === 'id_collision'
    ? 'A new task already exists. Reload the plan before saving.'
    : 'This plan changed on another device. Reload it before saving.', code: 'PLAN_CONFLICT' }, 409);
  const [saved] = await db.select().from(dayPlans).where(and(eq(dayPlans.userId, user.id), eq(dayPlans.date, date.data)));
  return c.json((await hydrateDayPlans(user.id, [saved!]))[0]!);
});

export default router;
