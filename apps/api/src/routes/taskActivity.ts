import { Hono } from 'hono';
import { z } from 'zod';
import { taskEvents, tasks, users, and, desc, eq, sql } from '@lucidity/db';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { assertTaskAccess } from '../lib/authz.js';

const cursorSchema = z.object({ at: z.iso.datetime({ offset: true }), id: z.uuid() });
const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(500).optional(),
});

const router = new Hono();
router.get('/:taskId/activity', async (c) => {
  const user = await getCurrentUser(c);
  if (!z.uuid().safeParse(c.req.param('taskId')).success) {
    return c.json({ error: 'Invalid task' }, 400);
  }
  const [task] = await db.select().from(tasks).where(eq(tasks.id, c.req.param('taskId')));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'read');

  const query = querySchema.safeParse(c.req.query());
  if (!query.success) return c.json({ error: 'Invalid activity query' }, 400);
  let cursor: z.infer<typeof cursorSchema> | undefined;
  if (query.data.cursor) {
    try {
      cursor = cursorSchema.parse(JSON.parse(Buffer.from(query.data.cursor, 'base64url').toString()));
    } catch {
      return c.json({ error: 'Invalid activity cursor' }, 400);
    }
  }
  const rows = await db.select({
    id: taskEvents.id, taskId: taskEvents.taskId,
    occurrenceId: taskEvents.occurrenceId, occurrenceDate: taskEvents.occurrenceDate,
    actorId: taskEvents.actorId, actorKind: taskEvents.actorKind,
    actorName: users.name, actorHandle: users.handle,
    agentProvider: taskEvents.agentProvider, agentModel: taskEvents.agentModel,
    agentClient: taskEvents.agentClient, type: taskEvents.type,
    changes: taskEvents.changes, createdAt: taskEvents.createdAt,
    // Keep PostgreSQL's microseconds in the cursor; JS Dates truncate them.
    cursorAt: sql<string>`to_char(${taskEvents.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  }).from(taskEvents).leftJoin(users, eq(users.id, taskEvents.actorId))
    .where(and(eq(taskEvents.taskId, task.id), cursor
      ? sql`(${taskEvents.createdAt}, ${taskEvents.id}) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
      : undefined))
    .orderBy(desc(taskEvents.createdAt), desc(taskEvents.id)).limit(query.data.limit + 1);

  const page = rows.slice(0, query.data.limit);
  const last = page.at(-1);
  const nextCursor = rows.length > query.data.limit && last
    ? Buffer.from(JSON.stringify({ at: last.cursorAt, id: last.id })).toString('base64url')
    : null;
  return c.json({
    events: page.map(({ cursorAt: _cursorAt, ...event }) => event),
    nextCursor,
  });
});

export default router;
