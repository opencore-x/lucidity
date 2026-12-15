import { z } from 'zod';

export const TaskAgentRunTargetSchema = z.object({
  computerId: z.string().min(1).max(128),
  repoId: z.string().min(1).max(255),
}).strict();

export const TaskAgentRunScheduleSchema = TaskAgentRunTargetSchema.extend({
  runAt: z.iso.datetime({ offset: true }),
  workerId: z.uuidv7().optional(),
}).strict();

export const TaskAgentRunStatusSchema = z.enum([
  'scheduled', 'queued', 'running', 'completed', 'failed', 'cancelled',
]);

export const TaskAgentRunSchema = TaskAgentRunScheduleSchema.extend({
  id: z.uuidv7(),
  workerId: z.uuidv7(),
  newWorktree: z.boolean(),
  taskId: z.uuidv7(),
  status: TaskAgentRunStatusSchema,
});

export const TaskAgentRunDeliverySchema = TaskAgentRunSchema.extend({
  title: z.string().min(1).max(500),
  description: z.string().nullable(),
});

export const TaskAgentRunActionSchema = z.object({
  computerId: TaskAgentRunTargetSchema.shape.computerId,
  action: z.enum(['queue', 'start', 'complete', 'fail', 'cancel']),
}).strict();

export type TaskAgentRun = z.infer<typeof TaskAgentRunSchema>;
export type TaskAgentRunDelivery = z.infer<typeof TaskAgentRunDeliverySchema>;
export type TaskAgentRunAction = z.infer<typeof TaskAgentRunActionSchema>['action'];
