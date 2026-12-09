import { Hono } from 'hono';
import { z } from 'zod';
import { tasks, eq, and, sql } from '@lucidity/db';
import { SnoozeReminderSchema } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds, assertTaskAccess, taskAccessCondition } from '../lib/authz.js';
import { taskActor } from '../lib/taskActivity.js';
import { snoozeReminder } from '../lib/reminderSnooze.js';

const router = new Hono();
// Bounded local-notification fallback for clients whose server delivery is not enabled yet.
router.get('/reminders', async (c) => {
  const user = await getCurrentUser(c);
  const ids = await accessibleProjectIds(user.id, 'read');
  const rows = await db.select().from(tasks).where(and(taskAccessCondition(user.id, ids),
    sql`${tasks.status} <> 'completed' AND ${tasks.reminderAt} > (now() AT TIME ZONE 'UTC')`,
    sql`coalesce(${tasks.assigneeId}, ${tasks.userId}) = ${user.id}::uuid`,
  )).orderBy(tasks.reminderAt).limit(50);
  return c.json({ tasks: rows });
});
router.post('/:taskId/reminder/snooze', async (c) => {
  const user = await getCurrentUser(c);
  const taskId = c.req.param('taskId');
  const parsed = SnoozeReminderSchema.safeParse(await c.req.json().catch(() => null));
  if (!z.uuid().safeParse(taskId).success || !parsed.success) return c.json({ error: 'Invalid snooze request' }, 400);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');
  return c.json(await snoozeReminder(task.id, parsed.data, taskActor(c, user.id)));
});
export default router;
