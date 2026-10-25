import { Hono } from 'hono';
import { z } from 'zod';
import { lucidInvocations, eq, and, inArray, desc, sql } from '@lucidity/db';
import { db, withDatabaseTransaction } from '../lib/db.js';
import { getCurrentUser, callerUsedApiKey } from '../lib/auth.js';
import { socialMutation } from '../lib/messagingSafety.js';
import { assertInvocationAccess, invocationContextHash, lucidIdentityAvailable, privateInvocation,
  completeInvocation, shareInvocation, validInvocation } from '../lib/lucidInvocations.js';
import { routingOf, saveRouting, writeRoutingEvent } from '../lib/repositoryRouting.js';

const router = new Hono();
router.use('*', async (c, next) => {
  if (c.req.method === 'GET') return next();
  await getCurrentUser(c);
  await withDatabaseTransaction(async () => {
    // Match the access-projection -> social lock order used by task writes.
    await db.execute(sql`SELECT pg_advisory_xact_lock(721439811123)`);
    await socialMutation(c, next);
  });
});

router.get('/identity', async (c) => {
  await getCurrentUser(c);
  return c.json({ available: await lucidIdentityAvailable() });
});

router.get('/invocations', async (c) => {
  const user = await getCurrentUser(c);
  if (c.req.query('pending') === '1') {
    if (!callerUsedApiKey(c)) return c.json({ error: 'Computer authentication required' }, 403);
    const rows = await db.select().from(lucidInvocations).where(and(eq(lucidInvocations.userId, user.id),
      inArray(lucidInvocations.status, ['queued', 'running']))).orderBy(lucidInvocations.status, lucidInvocations.id).limit(20);
    return c.json(rows.map(privateInvocation));
  }
  const taskId = c.req.query('taskId');
  const conversationId = c.req.query('conversationId');
  if (!!taskId === !!conversationId || !z.uuid().safeParse(taskId ?? conversationId).success)
    return c.json({ error: 'Choose a task or conversation' }, 400);
  const rows = await db.select().from(lucidInvocations).where(and(eq(lucidInvocations.userId, user.id), taskId
    ? eq(lucidInvocations.taskId, taskId) : eq(lucidInvocations.conversationId, conversationId!)))
    .orderBy(desc(lucidInvocations.id)).limit(50);
  for (const row of rows) await assertInvocationAccess(row, user.id);
  return c.json(rows.map(privateInvocation));
});

router.get('/invocations/:id', async (c) => {
  const user = await getCurrentUser(c);
  if (!z.uuid().safeParse(c.req.param('id')).success) return c.json({ error: 'Invalid invocation' }, 400);
  const [row] = await db.select().from(lucidInvocations).where(and(eq(lucidInvocations.id, c.req.param('id')), eq(lucidInvocations.userId, user.id)));
  if (!row) return c.json({ error: 'Invocation not found' }, 404);
  await assertInvocationAccess(row, user.id);
  c.header('Cache-Control', 'private, no-store');
  return c.json({ invocation: privateInvocation(row), response: row.response });
});

const ActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('stop') }),
  z.object({ action: z.literal('share'), content: z.string().trim().min(1).max(4000) }),
  z.object({ action: z.literal('claim'), claimToken: z.uuid() }),
  z.object({ action: z.literal('heartbeat'), claimToken: z.uuid() }),
  z.object({ action: z.literal('complete'), claimToken: z.uuid(), content: z.string().trim().min(1).max(4000) }),
  z.object({ action: z.literal('fail'), claimToken: z.uuid() }),
]);

router.post('/invocations/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const parsed = ActionSchema.safeParse(await c.req.json().catch(() => null));
  if (!z.uuid().safeParse(id).success || !parsed.success) return c.json({ error: 'Invalid invocation action' }, 400);
  const action = parsed.data;
  const [row] = await db.select().from(lucidInvocations).where(and(eq(lucidInvocations.id, id), eq(lucidInvocations.userId, user.id))).for('update');
  if (!row) return c.json({ error: 'Invocation not found' }, 404);
  // Stop remains available after access changes and cannot publish anything.
  if (action.action === 'share') {
    // Sharing never changes the private original. The first share wins on retry.
    await assertInvocationAccess(row, user.id, true);
    if (row.status !== 'completed' || !row.response) return c.json({ error: 'No reply to share' }, 409);
    if (!row.sharedReplyId) {
      if (!(await validInvocation(row))) return c.json({ error: 'The request changed. Start a new request before sharing.' }, 409);
      await shareInvocation(row, action.content);
    }
  } else if (action.action === 'stop') {
    if (['queued', 'running'].includes(row.status)) {
      const routing = routingOf(row), run = routing?.runs.at(-1);
      if (routing && run && !['completed', 'failed', 'stopped', 'corrected'].includes(run.state)) {
        run.state = 'stopped';
        await writeRoutingEvent(row, routing, { decisionId: run.decisionId, kind: 'outcome', selectedRepositoryId: run.repositoryId,
          reporter: 'user', verification: 'user_confirmed', reason: 'The invoking user stopped this request.', outcome: 'stopped' });
        await saveRouting(row, routing, 'Stopped. Existing Code work is preserved.', 'stopped');
      } else await db.update(lucidInvocations)
        .set({ status: 'stopped', detail: 'Stopped. Lucid will not publish a reply.', updatedAt: new Date() }).where(eq(lucidInvocations.id, id));
    }
  } else {
    if (!callerUsedApiKey(c)) return c.json({ error: 'Computer authentication required' }, 403);
    if (row.claimToken && row.claimToken !== action.claimToken) return c.json({ error: 'Another computer owns this invocation' }, 409);
    if (action.action === 'complete' && row.routing && routingOf(row)?.state !== 'general')
      return c.json({ error: 'Code results stay in the linked worktree.' }, 409);
    if (['queued', 'running'].includes(row.status)) {
      const context = await validInvocation(row);
      if (context) {
        if (action.action === 'claim') {
          if (row.status === 'queued') await db.update(lucidInvocations).set({ status: 'running', claimToken: action.claimToken,
            contextHash: invocationContextHash(context), heartbeatAt: new Date(), updatedAt: new Date(), detail: 'Lucid is working on this request.' }).where(eq(lucidInvocations.id, id));
          else await db.update(lucidInvocations).set({ heartbeatAt: new Date() }).where(eq(lucidInvocations.id, id));
          const [updated] = await db.select().from(lucidInvocations).where(eq(lucidInvocations.id, id));
          return c.json({ invocation: privateInvocation(updated!), context, routing: routingOf(updated!) });
        }
        if (row.status !== 'running' || !row.claimToken) return c.json({ error: 'Claim this invocation first' }, 409);
        if (action.action === 'heartbeat') await db.update(lucidInvocations).set({ heartbeatAt: new Date() }).where(eq(lucidInvocations.id, id));
        if (action.action === 'complete') await completeInvocation(row, action.content);
        if (action.action === 'fail') await db.update(lucidInvocations).set({ status: 'failed',
          detail: 'Lucid could not finish this run. Send a new request to try again.', updatedAt: new Date() }).where(eq(lucidInvocations.id, id));
      }
    }
  }
  const [updated] = await db.select().from(lucidInvocations).where(eq(lucidInvocations.id, id));
  return c.json({ invocation: privateInvocation(updated!), routing: routingOf(updated!) });
});

export default router;
