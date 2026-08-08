import { z } from 'zod';
import { TaskSchema } from './task.js';

export const REQUEST_KIND_VALUES = ['procurement'] as const;
export type RequestKind = (typeof REQUEST_KIND_VALUES)[number];

/**
 * The key a project has to carry to be an org's request queue. Not configurable:
 * the identifier people quote out loud (PROC-142) is the whole point, so it has
 * to be the same string at every org rather than whatever each one picked.
 */
export const PROCUREMENT_PROJECT_KEY = 'PROC';
export const PROCUREMENT_PROJECT_NAME = 'Procurement';

/**
 * Procurement vocabulary over the shared task statuses.
 *
 * The enum is untouched — these are labels, applied in the request UI only. A
 * ticket that reads "Ordered" is `in_progress` underneath, so it sorts, filters
 * and searches exactly like every other task, and turning a task into a ticket
 * is a matter of which screen you're looking at.
 */
export const REQUEST_STATUS_LABELS = {
  pending: 'Raised',
  in_progress: 'Ordered',
  blocked: 'Stuck',
  completed: 'Received',
  deferred: 'Parked',
} as const;

/** What the card sends. `title` is what was asked for; `dueDate` is needed-by. */
export const CreateRequestSchema = z.object({
  id: z.uuidv7().optional(),
  organizationId: z.uuidv7(),
  title: z.string().min(1).max(500),
  kind: z.enum(REQUEST_KIND_VALUES).default('procurement'),
  quantity: z.number().int().positive().nullable().optional(),
  forProjectId: z.uuidv7().nullable().optional(),
  assigneeId: z.uuidv7().nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  isPrivate: z.boolean().default(false),
});

export const RequestSchema = z.object({
  id: z.uuidv7(),
  taskId: z.uuidv7(),
  organizationId: z.uuidv7(),
  kind: z.enum(REQUEST_KIND_VALUES),
  quantity: z.number().nullable(),
  forProjectId: z.uuidv7().nullable(),
  isPrivate: z.boolean(),
  notes: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const UpdateRequestSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  quantity: z.number().int().positive().nullable().optional(),
  forProjectId: z.uuidv7().nullable().optional(),
  assigneeId: z.uuidv7().nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  isPrivate: z.boolean().optional(),
  status: z.enum(['pending', 'in_progress', 'completed', 'blocked', 'deferred']).optional(),
});

/**
 * What a list returns: the task (identifier, title, status, assignee, due date)
 * with its request fields attached, so a row needs one request rather than two.
 */
export const RequestWithTaskSchema = RequestSchema.extend({
  task: TaskSchema,
  /** `PROC-142`, precomputed — the client shouldn't have to look up the key. */
  identifier: z.string().nullable(),
  /** Name of the project this was requested FOR, when there is one. */
  forProjectName: z.string().nullable(),
});
