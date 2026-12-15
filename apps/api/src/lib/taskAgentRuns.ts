import type { Context } from 'hono';
import { z } from 'zod';
import { computers, eq, and, taskAgentRuns, tasks } from '@lucidity/db';
import { TaskAgentRunScheduleSchema, TaskAgentRunSchema } from '@lucidity/shared';
import { db } from './db.js';
import { callerUsedApiKey } from './auth.js';
import { assertTaskAccess } from './authz.js';
import { badRequestError, createError, forbiddenError, notFoundError } from './errors.js';

export const TaskAgentRunCreateSchema = z.object({
  scheduleKey: z.uuid(),
  schedule: TaskAgentRunScheduleSchema,
}).strict();

export function parseAgentRunInput<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw badRequestError('Invalid scheduled agent run.');
  return parsed.data;
}

export async function requireAgentRunComputer(c: Context, userId: string, computerId: string) {
  if (!callerUsedApiKey(c)) throw forbiddenError('Use the paired computer to schedule and deliver agent runs.');
  const [computer] = await db.select({ id: computers.id }).from(computers)
    .where(and(eq(computers.userId, userId), eq(computers.id, computerId)));
  if (!computer) throw forbiddenError('This computer is no longer paired.');
}

export function runView(row: typeof taskAgentRuns.$inferSelect) {
  const { id, taskId, computerId, repoId, workerId, newWorktree, runAt, status } = row;
  return TaskAgentRunSchema.parse({ id, taskId, computerId, repoId, workerId, newWorktree, runAt: runAt.toISOString(), status });
}

export async function taskAgentRunFor(userId: string, taskId: string) {
  const [row] = await db.select().from(taskAgentRuns)
    .where(and(eq(taskAgentRuns.userId, userId), eq(taskAgentRuns.taskId, taskId)));
  return row;
}

export const runConflict = (message: string) => createError('AGENT_RUN_CONFLICT', message, 409);

export async function existingScheduledTask(userId: string, input: z.infer<typeof TaskAgentRunCreateSchema>,
  title: string, description: string | undefined) {
  const [row] = await db.select().from(taskAgentRuns).where(eq(taskAgentRuns.scheduleKey, input.scheduleKey));
  if (!row) return;
  if (row.userId !== userId) throw notFoundError('Scheduled task is unavailable.');
  const { schedule } = input;
  if (row.computerId !== schedule.computerId || row.repoId !== schedule.repoId ||
      row.runAt.getTime() !== Date.parse(schedule.runAt) || row.newWorktree !== !schedule.workerId ||
      (schedule.workerId && row.workerId !== schedule.workerId) || row.title !== title ||
      row.description !== (description ?? null)) throw runConflict('This schedule ID already belongs to a different request.');
  const [task] = await db.select().from(tasks).where(eq(tasks.id, row.taskId));
  if (!task || task.deletedAt) throw notFoundError('Scheduled task is unavailable.');
  await assertTaskAccess(userId, task, 'read');
  return { ...task, agentRun: runView(row) };
}
