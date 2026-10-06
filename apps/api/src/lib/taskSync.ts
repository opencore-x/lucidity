import { createHash } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { taskSyncReceipts, tasks, eq, and, sql } from '@lucidity/db';
import {
  parseTaskSyncAction, TASK_SYNC_OPERATION_HEADER, TASK_SYNC_VERSION_HEADER, TASK_SYNC_VERSION,
} from '@lucidity/shared';
import { db, withDatabaseTransaction } from './db.js';
import { getCurrentUser } from './auth.js';
import { createError } from './errors.js';

class RejectedUpload extends Error {}

/** Opt-in protocol: ordinary REST clients keep their existing response shapes. */
export const taskSyncUpload: MiddlewareHandler = async (c, next) => {
  const operationId = c.req.header(TASK_SYNC_OPERATION_HEADER);
  const version = c.req.header(TASK_SYNC_VERSION_HEADER);
  if (!operationId && !version) return next();
  if (version !== TASK_SYNC_VERSION) return c.json({ error: 'Update the app before synchronizing.', code: 'SYNC_VERSION' }, 426);
  if (!z.uuid().safeParse(operationId).success) return c.json({ error: 'Invalid sync operation ID' }, 400);
  const user = await getCurrentUser(c);
  const rawBody = await c.req.text();
  let action;
  try {
    action = parseTaskSyncAction(c.req.method, c.req.path, rawBody ? JSON.parse(rawBody) : undefined);
  } catch {
    return c.json({ error: 'Invalid task sync action', code: 'SYNC_ACTION' }, 400);
  }
  const requestHash = createHash('sha256').update(JSON.stringify([version, c.req.method, c.req.path, rawBody])).digest('hex');
  try {
    await withDatabaseTransaction(async () => {
      // Take the projection barrier before receipt/row locks. A graph mutation
      // must not hold a task row while waiting for a concurrent content writer.
      const graphChange = action.kind === 'trash' || action.kind === 'restore' ||
        (action.kind === 'update' && ['projectId', 'parentTaskId', 'assigneeId'].some(key => key in action.data));
      await db.execute(graphChange
        ? sql`SELECT pg_advisory_xact_lock(721439811123)`
        : sql`SELECT pg_advisory_xact_lock_shared(721439811123)`);
      // The unique insert waits for a concurrent delivery, then observes its receipt.
      // A failed handler rolls the receipt back along with every domain write.
      const inserted = await db.insert(taskSyncReceipts).values({
        userId: user.id, operationId: operationId!, requestHash,
      }).onConflictDoNothing().returning();
      if (!inserted.length) {
        const [receipt] = await db.select().from(taskSyncReceipts).where(and(
          eq(taskSyncReceipts.userId, user.id), eq(taskSyncReceipts.operationId, operationId!),
        ));
        if (receipt?.requestHash !== requestHash) throw createError('SYNC_ID_REUSED', 'This upload ID was already used for another change.', 409);
        return;
      }
      if (action.kind === 'reorder') {
        // A stable lock order also covers overlapping reordered sets.
        await db.execute(sql`SELECT id FROM ${tasks} WHERE id IN (${sql.join(action.taskIds.map(id => sql`${id}::uuid`), sql`, `)}) ORDER BY id FOR UPDATE`);
      } else if ('taskId' in action) {
        // Domain handlers read the current task after acquiring its mutation lock.
        await db.execute(sql`SELECT id FROM ${tasks} WHERE id = ${action.taskId}::uuid FOR UPDATE`);
      }
      await next();
      if (c.res.status < 200 || c.res.status >= 300) throw new RejectedUpload();
    });
  } catch (error) {
    if (error instanceof RejectedUpload) return;
    throw error;
  }
  // Do not return or retain a task snapshot. It may be stale or no longer readable
  // on a later retry. PowerSync's authorized download stream delivers current data.
  c.res = c.json({ operationId, accepted: true }, 200);
};
