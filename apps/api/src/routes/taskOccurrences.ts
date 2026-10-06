import { Hono } from 'hono';
import { z } from 'zod';
import { tasks, taskOccurrences, eq, and, desc, sql } from '@lucidity/db';
import { TASK_SYNC_OPERATION_HEADER, OccurrenceIdentitySchema, UpdateOccurrenceSchema } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { assertTaskAccess } from '../lib/authz.js';
import { taskActor } from '../lib/taskActivity.js';
import { resolveSyncOccurrence, updateOccurrence } from '../lib/taskOccurrences.js';

const router = new Hono();
router.get('/:taskId/occurrences/:occurrenceId', async (c) => {
  const user = await getCurrentUser(c);
  if (![c.req.param('taskId'), c.req.param('occurrenceId')].every((id) => z.uuid().safeParse(id).success)) return c.json({ error: 'Invalid occurrence' }, 400);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, c.req.param('taskId')));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'read');
  const [occurrence] = await db.select().from(taskOccurrences).where(and(eq(taskOccurrences.id, c.req.param('occurrenceId')), eq(taskOccurrences.taskId, task.id)));
  return occurrence ? c.json(occurrence) : c.json({ error: 'Occurrence not found' }, 404);
});
router.get('/:taskId/occurrences', async (c) => {
  const user = await getCurrentUser(c);
  if (!z.uuid().safeParse(c.req.param('taskId')).success) return c.json({ error: 'Invalid task' }, 400);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, c.req.param('taskId')));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'read');
  const query = z.object({ offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(50) }).safeParse(c.req.query());
  if (!query.success) return c.json({ error: 'Invalid occurrence query' }, 400);
  const rows = await db.select().from(taskOccurrences).where(eq(taskOccurrences.taskId, task.id))
    .orderBy(desc(sql`${taskOccurrences.id} = ${task.currentOccurrenceId}::uuid`), desc(taskOccurrences.scheduledDate), desc(taskOccurrences.id)).limit(query.data.limit + 1).offset(query.data.offset);
  return c.json({ occurrences: rows.slice(0, query.data.limit), hasMore: rows.length > query.data.limit });
});
router.patch('/:taskId/occurrences/:occurrenceId', async (c) => {
  const user = await getCurrentUser(c);
  if (![c.req.param('taskId'), c.req.param('occurrenceId')].every((id) => z.uuid().safeParse(id).success)) {
    return c.json({ error: 'Invalid occurrence' }, 400);
  }
  const parsed = UpdateOccurrenceSchema.extend({ occurrenceIdentity: OccurrenceIdentitySchema.optional() }).safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, c.req.param('taskId')));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');
  const occurrence = await resolveSyncOccurrence(task.id, c.req.param('occurrenceId'), c.req.header(TASK_SYNC_OPERATION_HEADER) ? parsed.data.occurrenceIdentity : undefined);
  if (!occurrence) return c.json({ error: 'Occurrence not found' }, 404);
  if (occurrence.state === 'cancelled') return c.json({ error: 'This occurrence was cancelled by a series edit' }, 409);
  const result = await updateOccurrence(task.id, occurrence.id, parsed.data, taskActor(c, user.id));
  return c.json(result);
});
export default router;
