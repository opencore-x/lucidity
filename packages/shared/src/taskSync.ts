import { z } from 'zod';
import { CreateTaskSchema, UpdateTaskSchema } from './schemas/task.js';
import { CreateProjectSchema } from './schemas/project.js';
import { CreateMilestoneSchema } from './schemas/milestone.js';
import { UpdateOccurrenceSchema } from './recurrence.js';

export const TASK_SYNC_VERSION = '1';
export const TASK_SYNC_VERSION_HEADER = 'X-Lucidity-Sync-Version';
export const TASK_SYNC_OPERATION_HEADER = 'X-Lucidity-Operation-Id';

export const OccurrenceIdentitySchema = z.object({ version: z.number().int().min(1), ordinal: z.number().int().min(0).max(100000) }).strict();
const taskId = z.uuidv7();
export const TaskSyncActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create_project'), data: CreateProjectSchema.extend({ id: taskId }).strict() }).strict(),
  z.object({ kind: z.literal('create_milestone'), data: CreateMilestoneSchema.extend({ id: taskId }).strict() }).strict(),
  z.object({ kind: z.literal('reorder'), taskIds: z.array(taskId).min(1).max(1000).refine(ids => new Set(ids).size === ids.length, 'Task IDs must be distinct') }).strict(),
  z.object({ kind: z.literal('create'), data: CreateTaskSchema.extend({ id: taskId }).strict() }).strict(),
  z.object({ kind: z.literal('update'), taskId, data: UpdateTaskSchema.strict() }).strict(),
  z.object({ kind: z.literal('complete'), taskId, state: z.enum(['pending', 'completed']), occurrenceId: z.uuid().optional(), occurrenceIdentity: OccurrenceIdentitySchema.optional() }).strict(),
  z.object({ kind: z.literal('occurrence'), taskId, occurrenceId: z.uuid(), occurrenceIdentity: OccurrenceIdentitySchema.optional(), data: UpdateOccurrenceSchema.strict() }).strict(),
  z.object({ kind: z.literal('trash'), taskId }).strict(),
  z.object({ kind: z.literal('restore'), taskId, deletionBatchId: z.uuid() }).strict(),
]);
export type TaskSyncAction = z.infer<typeof TaskSyncActionSchema>;

export const TaskSyncCommandSchema = z.object({
  version: z.literal(1),
  operationId: z.uuid(),
  action: TaskSyncActionSchema,
}).strict();
export type TaskSyncCommand = z.infer<typeof TaskSyncCommandSchema>;

export const TaskSyncAckSchema = z.object({ operationId: z.uuid(), accepted: z.literal(true) });

export function taskSyncRequest(command: TaskSyncCommand) {
  const { action } = command;
  const base = '/api/tasks';
  let method: string, path: string, body: unknown;
  switch (action.kind) {
    case 'create_project': method = 'POST'; path = '/api/projects'; body = action.data; break;
    case 'create_milestone': method = 'POST'; path = '/api/milestones'; body = action.data; break;
    case 'reorder': method = 'PATCH'; path = `${base}/reorder`; body = { taskIds: action.taskIds }; break;
    case 'create': method = 'POST'; path = base; body = action.data; break;
    case 'update': method = 'PATCH'; path = `${base}/${action.taskId}`; body = action.data; break;
    case 'complete':
      method = 'PATCH'; path = `${base}/${action.taskId}/complete`;
      body = { state: action.state, occurrenceId: action.occurrenceId, occurrenceIdentity: action.occurrenceIdentity }; break;
    case 'occurrence': method = 'PATCH'; path = `${base}/${action.taskId}/occurrences/${action.occurrenceId}`; body = { ...action.data, occurrenceIdentity: action.occurrenceIdentity }; break;
    case 'trash': method = 'DELETE'; path = `${base}/${action.taskId}`; break;
    case 'restore': method = 'POST'; path = `${base}/${action.taskId}/restore`; body = { deletionBatchId: action.deletionBatchId }; break;
  }
  return { path, method, body: body === undefined ? undefined : JSON.stringify(body), headers: {
    [TASK_SYNC_VERSION_HEADER]: TASK_SYNC_VERSION,
    [TASK_SYNC_OPERATION_HEADER]: command.operationId,
  } };
}

/** Restrict retryable uploads to the domain actions covered by this protocol. */
export function parseTaskSyncAction(method: string, path: string, body: unknown): TaskSyncAction {
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 2 && parts[0] === 'api' && method === 'POST' && ['projects', 'milestones'].includes(parts[1]!)) {
    return TaskSyncActionSchema.parse({ kind: parts[1] === 'projects' ? 'create_project' : 'create_milestone', data: body });
  }
  if (parts[0] !== 'api' || parts[1] !== 'tasks') throw new Error('Unsupported sync action');
  let action: unknown;
  if (parts.length === 2 && method === 'POST') action = { kind: 'create', data: body };
  if (parts.length === 3 && method === 'PATCH') action = { kind: 'update', taskId: parts[2], data: body };
  if (parts.length === 3 && parts[2] === 'reorder' && method === 'PATCH') action = { ...body as object, kind: 'reorder' };
  if (parts.length === 3 && method === 'DELETE' && body === undefined) action = { kind: 'trash', taskId: parts[2] };
  if (parts.length === 4 && parts[3] === 'complete' && method === 'PATCH') {
    action = { ...body as object, kind: 'complete', taskId: parts[2] };
  }
  if (parts.length === 4 && parts[3] === 'restore' && method === 'POST') {
    action = { ...body as object, kind: 'restore', taskId: parts[2] };
  }
  if (parts.length === 5 && parts[3] === 'occurrences' && method === 'PATCH') {
    const { occurrenceIdentity, ...data } = (body ?? {}) as Record<string, unknown>;
    action = { kind: 'occurrence', taskId: parts[2], occurrenceId: parts[4], occurrenceIdentity, data };
  }
  return TaskSyncActionSchema.parse(action);
}
