import { z } from 'zod';

export const TASK_ACTIVITY_FIELDS = [
  'title', 'description', 'status', 'dueDate', 'reminderAt', 'recurringFrequency',
  'projectId', 'milestoneId', 'parentTaskId', 'assigneeId', 'priority',
  'recurringReminder', 'recurrenceTimeZone',
] as const;

export const TaskActivityChangeSchema = z.object({
  field: z.enum(TASK_ACTIVITY_FIELDS),
  from: z.union([z.string(), z.number(), z.null()]),
  to: z.union([z.string(), z.number(), z.null()]),
});

export const TaskEventSchema = z.object({
  id: z.uuid(),
  taskId: z.uuid(),
  occurrenceId: z.uuid().nullable().optional(),
  occurrenceDate: z.iso.date().nullable().optional(),
  actorId: z.uuid().nullable(),
  actorKind: z.enum(['human', 'agent', 'system', 'unknown']),
  actorName: z.string().nullable(),
  actorHandle: z.string().nullable(),
  agentProvider: z.enum(['claude', 'codex']).nullable(),
  agentModel: z.string().nullable(),
  agentClient: z.string().nullable(),
  type: z.enum(['created', 'updated', 'deleted', 'restored', 'occurrence']),
  changes: z.array(TaskActivityChangeSchema),
  createdAt: z.coerce.date(),
});

export type TaskEvent = z.infer<typeof TaskEventSchema>;
export type TaskActivityChange = z.infer<typeof TaskActivityChangeSchema>;
export type TaskActivityPage = { events: TaskEvent[]; nextCursor: string | null };
