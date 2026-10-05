import { Hono } from 'hono';
import { z } from 'zod';
import { tasks, and, eq, inArray, isNotNull, desc, sql } from '@lucidity/db';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds, assertTaskAccess, taskAccessCondition } from '../lib/authz.js';
import { taskActor } from '../lib/taskActivity.js';
import { restoreTask } from '../lib/taskTrash.js';
import { TASK_SYNC_OPERATION_HEADER } from '@lucidity/shared';

const router = new Hono();
router.get('/trash', async (c) => {
  const user = await getCurrentUser(c);
  const query = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }).safeParse(c.req.query());
  if (!query.success) return c.json({ error: 'Invalid Trash query' }, 400);
  const ids = await accessibleProjectIds(user.id, 'write');
  const rows = await db.select().from(tasks).where(and(
    taskAccessCondition(user.id, ids, true), isNotNull(tasks.deletedAt),
    sql`${tasks.deletedAt} > now() - interval '30 days'`,
  )).orderBy(desc(tasks.deletedAt), desc(tasks.id)).limit(query.data.limit + 1).offset(query.data.offset);
  return c.json({ tasks: rows.slice(0, query.data.limit), hasMore: rows.length > query.data.limit });
});

router.post('/:id/restore', async (c) => {
  const user = await getCurrentUser(c);
  if (!z.uuid().safeParse(c.req.param('id')).success) return c.json({ error: 'Invalid task' }, 400);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, c.req.param('id')));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'write', { includeDeleted: true });
  if (c.req.header(TASK_SYNC_OPERATION_HEADER)) {
    const { deletionBatchId } = await c.req.json();
    if (task.deletionBatchId !== deletionBatchId) {
      return c.json({ error: 'This task was restored or deleted again on another device.', code: 'SYNC_TRASH_CHANGED' }, 409);
    }
  }
  if (task.deletedAt && task.deletedAt.getTime() <= Date.now() - 30 * 86400000) {
    return c.json({ error: 'The 30-day restore window has expired' }, 410);
  }
  if (task.parentTaskId) {
    const [parent] = await db.select({ deletedAt: tasks.deletedAt }).from(tasks).where(eq(tasks.id, task.parentTaskId));
    if (parent?.deletedAt) return c.json({ error: 'Restore the parent task first' }, 409);
  }
  const restoredIds = await restoreTask(task.id, taskActor(c, user.id));
  const [restored] = await db.select().from(tasks).where(eq(tasks.id, task.id));
  const restoredTasks = restoredIds.length
    ? await db.select().from(tasks).where(inArray(tasks.id, restoredIds)) : [restored];
  return c.json({ task: restored, restoredIds, tasks: restoredTasks });
});
export default router;
