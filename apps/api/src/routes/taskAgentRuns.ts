import { Hono } from 'hono';
import { z } from 'zod';
import { and, asc, eq, inArray, lte, taskAgentRuns, tasks } from '@lucidity/db';
import { TaskAgentRunActionSchema, TaskAgentRunTargetSchema } from '@lucidity/shared';
import { db, withDatabaseTransaction } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { assertTaskAccess } from '../lib/authz.js';
import { notFoundError } from '../lib/errors.js';
import {
  parseAgentRunInput, requireAgentRunComputer, runConflict, runView, taskAgentRunFor,
} from '../lib/taskAgentRuns.js';

const router = new Hono();

router.get('/task/:taskId', async c => {
  const user = await getCurrentUser(c);
  const taskId = parseAgentRunInput(z.uuidv7(), c.req.param('taskId'));
  const row = await taskAgentRunFor(user.id, taskId);
  if (!row) return c.json(null);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!task || task.deletedAt) return c.json(null);
  await assertTaskAccess(user.id, task, 'read');
  return c.json(runView(row));
});

router.post('/task/:taskId/cancel', async c => {
  const user = await getCurrentUser(c);
  const taskId = parseAgentRunInput(z.uuidv7(), c.req.param('taskId'));
  const [row] = await db.update(taskAgentRuns).set({ status: 'cancelled' })
    .where(and(eq(taskAgentRuns.taskId, taskId), eq(taskAgentRuns.userId, user.id),
      inArray(taskAgentRuns.status, ['scheduled', 'queued', 'cancelled']))).returning();
  if (!row) throw runConflict('This run can no longer be cancelled here. Open the worktree to stop an active run.');
  return c.json(runView(row));
});

router.get('/delivery', async c => {
  const user = await getCurrentUser(c);
  const computerId = parseAgentRunInput(TaskAgentRunTargetSchema.shape.computerId, c.req.query('computerId'));
  await requireAgentRunComputer(c, user.id, computerId);
  const rows = await db.select().from(taskAgentRuns).where(and(
    eq(taskAgentRuns.userId, user.id), eq(taskAgentRuns.computerId, computerId),
    lte(taskAgentRuns.runAt, new Date()), inArray(taskAgentRuns.status, ['scheduled', 'queued', 'running']),
  )).orderBy(asc(taskAgentRuns.runAt)).limit(100);
  return c.json(rows.map(row => ({ ...runView(row), title: row.title, description: row.description })));
});

const transitions = {
  queue: { from: 'scheduled', to: 'queued' },
  start: { from: 'queued', to: 'running' },
  complete: { from: 'running', to: 'completed' },
  fail: { from: ['scheduled', 'queued', 'running'], to: 'failed' },
  cancel: { from: ['queued', 'running'], to: 'cancelled' },
} as const;

router.post('/:id/delivery', async c => {
  const user = await getCurrentUser(c);
  const id = parseAgentRunInput(z.uuidv7(), c.req.param('id'));
  const input = parseAgentRunInput(TaskAgentRunActionSchema, await c.req.json());
  await requireAgentRunComputer(c, user.id, input.computerId);
  const transition = transitions[input.action];
  return withDatabaseTransaction(async () => {
    const scope = and(eq(taskAgentRuns.id, id), eq(taskAgentRuns.userId, user.id),
      eq(taskAgentRuns.computerId, input.computerId));
    const [linked] = await db.select({ taskId: taskAgentRuns.taskId }).from(taskAgentRuns).where(scope);
    if (!linked) throw notFoundError('Scheduled agent run is unavailable.');
    const checksTask = input.action === 'queue' || input.action === 'start';
    // Task deletion locks the task before cascading to the run.
    const [task] = checksTask ? await db.select().from(tasks).where(eq(tasks.id, linked.taskId)).for('update') : [];
    const [run] = await db.select().from(taskAgentRuns).where(scope).for('update');
    if (!run) throw notFoundError('Scheduled agent run is unavailable.');
    const allowed: readonly string[] = typeof transition.from === 'string' ? [transition.from] : transition.from;
    if (run.status === transition.to && input.action !== 'start') return c.json(runView(run));
    if (!allowed.includes(run.status)) throw runConflict('The scheduled run has already changed state.');
    if (checksTask) {
      if (run.runAt.getTime() > Date.now()) throw runConflict('This run is not due yet.');
      if (!task || task.deletedAt || !['pending', 'in_progress'].includes(task.status ?? '')) {
        const [cancelled] = await db.update(taskAgentRuns).set({ status: 'cancelled' }).where(scope).returning();
        return c.json(runView(cancelled));
      }
      await assertTaskAccess(user.id, task, 'write');
    }
    const [updated] = await db.update(taskAgentRuns).set({ status: transition.to }).where(scope).returning();
    return c.json(runView(updated));
  });
});

export default router;
