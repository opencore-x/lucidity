import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  DayPlanningExtractionSchema, DayPlanningReviewSchema,
  validateDayPlanningExtraction, validateDayPlanningMatches,
  type DayPlanningExtraction, type DayPlanningContext, type PlanInterpretation,
} from '@lucidity/shared';
import { projects, inArray } from '@lucidity/db';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds } from '../lib/authz.js';
import { findPlanningTasks } from '../lib/planningTasks.js';

const candidatesInput = z.object({ text: z.string().trim().min(1).max(4000), extraction: DayPlanningExtractionSchema });
async function catalogue(userId: string) {
  const ids = await accessibleProjectIds(userId);
  if (!ids.length) return [];
  if (ids.length > 200) throw new Error('There are too many projects for one review. Choose tasks manually.');
  return db.select({ id: projects.id, name: projects.name, key: projects.key }).from(projects).where(inArray(projects.id, ids));
}
async function candidates(userId: string, extraction: DayPlanningExtraction) {
  const rows = await Promise.all(extraction.actions.map((action) => findPlanningTasks(userId,
    `${action.title} ${action.words}`, { projectId: action.projectId, taskNumber: action.taskNumber, limit: 10 })));
  const context: Extract<DayPlanningContext, { phase: 'match' }> = {
    phase: 'match', actions: extraction.actions,
    candidates: rows.map((tasks, actionIndex) => ({ actionIndex, tasks: tasks.map((task) => ({
      id: task.id, title: task.title, projectId: task.projectId,
      projectName: task.projectName, taskNumber: task.taskNumber,
    })) })),
  };
  return { rows, context };
}
const router = new Hono();
router.use('*', bodyLimit({ maxSize: 180_000 }));
router.get('/context', async (c) => {
  const user = await getCurrentUser(c);
  return c.json({ phase: 'extract', projects: await catalogue(user.id) });
});
router.post('/candidates', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = candidatesInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Could not read the proposed actions. Review your words again.' }, 400);
  try {
    validateDayPlanningExtraction(parsed.data.text, parsed.data.extraction, await catalogue(user.id));
  } catch { return c.json({ error: 'Could not verify the actions or project access. Review your words again.' }, 409); }
  return c.json((await candidates(user.id, parsed.data.extraction)).context);
});
router.post('/review', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = DayPlanningReviewSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Could not read the proposed plan. Review your words again.' }, 400);
  const { text, extraction, matching } = parsed.data;
  let found: Awaited<ReturnType<typeof candidates>>;
  try {
    validateDayPlanningExtraction(text, extraction, await catalogue(user.id));
    found = await candidates(user.id, extraction);
    validateDayPlanningMatches(found.context, matching);
  } catch { return c.json({ error: 'A task or project in the review is no longer available. Review your words again.' }, 409); }
  const result: PlanInterpretation = { suggestions: [], unresolved: extraction.questions.map((item) => item.question) };
  const seen = new Set<string>();
  for (const match of [...matching.matches].sort((a, b) => a.actionIndex - b.actionIndex)) {
    const action = extraction.actions[match.actionIndex]!;
    const task = match.taskId ? found.rows[match.actionIndex]!.find((row) => row.id === match.taskId)! : null;
    if (match.question || (!task && action.taskNumber !== null)) {
      result.unresolved.push(match.question ?? `Which project task #${action.taskNumber} did you mean?`);
      continue;
    }
    const key = task ? `${task.id}:${task.occurrenceId ?? ''}` : action.title.toLowerCase();
    if (seen.has(key)) {
      if (action.focus) {
        const existing = result.suggestions.find((item) => task ? item.task?.id === task.id : item.title.toLowerCase() === key);
        if (existing) existing.focus = true;
      }
      continue;
    }
    seen.add(key);
    result.suggestions.push({ words: action.words, title: task?.title ?? action.title, task, focus: action.focus });
  }
  return c.json(result);
});
export default router;
