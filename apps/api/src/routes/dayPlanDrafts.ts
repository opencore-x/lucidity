import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { JevDecisionClient, interpretDayPlan, type DecisionClient } from '@lucidity/decisions';
import { InterpretDayPlanSchema } from '@lucidity/shared';
import { sql } from '@lucidity/db';
import { uuidv7 } from 'uuidv7';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { consentRequired } from '../lib/aiConsent.js';
import { findPlanningTasks } from '../lib/planningTasks.js';
import { smartCaptureConfig } from '../smartCapture/config.js';
import { taskActor, withTaskActorBatch } from '../lib/taskActivity.js';

export function createDayPlanDraftRouter(options: { client?: DecisionClient } = {}) {
  const router = new Hono();
  router.use('*', bodyLimit({ maxSize: 20_000 }));
  router.get('/tasks', async (c) => {
    const user = await getCurrentUser(c);
    const text = c.req.query('q') ?? '';
    if (text.length > 4000) return c.json({ error: 'Try a shorter task search.' }, 400);
    return c.json(await findPlanningTasks(user.id, text));
  });
  router.post('/interpret', async (c) => {
    const user = await getCurrentUser(c);
    const parsed = InterpretDayPlanSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Use up to 4,000 characters, or add tasks manually.' }, 400);
    if (!options.client) return c.json({ error: 'Update Lucidity to review your day with the thinking model on your computer.' }, 410);
    const config = smartCaptureConfig();
    if (!config.enabled && !options.client) return c.json({ error: 'Speech review is unavailable right now. Your words are kept; you can add tasks manually.' }, 503);
    const grant = await db.execute(sql`SELECT 1 FROM feature_grants g WHERE capture_grant_matches(g.id, ${user.id}::uuid, NULL) LIMIT 1`);
    if (!(grant as unknown as { rows: unknown[] }).rows.length)
      return c.json(await consentRequired(user.id, 'Allow AI features in Settings to review your day by voice. You can still plan with existing tasks or type new ones.')
        ?? { error: 'AI review isn’t enabled on this account. You can still plan with existing tasks or type new ones.' }, 403);
    const candidates = await findPlanningTasks(user.id, parsed.data.text);
    // Use the capture worker's reservation lock so parallel requests cannot run
    // past the shared daily cap. Reserve before calling the provider, even on error.
    const [, reservation] = await withTaskActorBatch(taskActor(c, user.id), (database) => [
      database.execute(sql`SELECT pg_advisory_xact_lock(55457)`),
      database.execute(sql`INSERT INTO capture_attempts(id, started_at)
        SELECT ${uuidv7()}::uuid, now() WHERE
        (SELECT count(*) FROM capture_attempts WHERE reserved_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
          < ${config.enabled ? config.dailyLimit : 100}
        RETURNING id`),
    ]);
    if (!(reservation as unknown as { rows: unknown[] }).rows.length)
      return c.json({ error: 'AI review has reached today’s limit. You can still add tasks manually.' }, 429);
    const client = options.client ?? new JevDecisionClient({ apiKey: config.enabled ? config.apiKey : '', timeoutMs: 10_000 });
    const result = await interpretDayPlan(client, parsed.data.text, candidates, c.req.raw.signal);
    if (!result) return c.json({ error: 'Couldn’t review your words. Try again or add tasks manually.' }, 503);
    return c.json(result);
  });
  return router;
}
