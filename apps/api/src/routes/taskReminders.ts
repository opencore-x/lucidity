import { Hono } from 'hono';
import { tasks, and, sql } from '@lucidity/db';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds, taskAccessCondition } from '../lib/authz.js';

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
export default router;
