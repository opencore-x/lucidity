import { z } from 'zod';
import { CaptureContextSchema } from '../smartCapture.js';
import { RecurrenceTimeZoneSchema, RecurringReminderSchema } from '../recurrence.js';
import {
  TASK_STATUS_VALUES,
  PRIORITY_MIN,
  PRIORITY_MAX,
  RECURRING_FREQUENCY_VALUES,
} from '../constants.js';

// What client sends when creating a task
export const CreateTaskSchema = z.object({
  // Optional client-generated UUIDv7. When provided the server uses it as the row id
  // instead of minting its own, so an optimistic row and its saved row share one stable
  // id (no temp→real swap). Omitted by older/other clients → server generates the id.
  id: z.uuidv7().optional(),
  captureContext: CaptureContextSchema.optional(),
  title: z.string().min(1).max(500),
  projectId: z.uuidv7().nullable().optional(),
  milestoneId: z.uuidv7().nullable().optional(),
  parentTaskId: z.uuidv7().optional(),
  // Who is DOING this, as opposed to `userId`, who typed it in. Distinct on
  // purpose: userId is immutable creator attribution, assigneeId is reassignable
  // and may be anyone who can already see the task's project.
  assigneeId: z.uuidv7().nullable().optional(),
  description: z.string().optional(),
  status: z.enum(TASK_STATUS_VALUES).default('pending'),
  priority: z.number().min(PRIORITY_MIN).max(PRIORITY_MAX).default(500),
  position: z.number().optional(),
  completedAt: z.coerce.date().optional(),
  // Null is an explicit "no date" (it locks the date for smart capture). Without
  // nullable() the coercion turns it into 1 January 1970.
  dueDate: z.coerce.date().nullable().optional(),
  reminderAt: z.coerce.date().nullable().optional(),
  recurringFrequency: z.enum(RECURRING_FREQUENCY_VALUES).nullable().optional(),
  recurrenceTimeZone: RecurrenceTimeZoneSchema.optional(),
  recurrenceAnchor: z.iso.date().nullable().optional(),
  recurringReminder: RecurringReminderSchema.nullable().optional(),
});

/**
 * The assignee's public identity, attached by list endpoints so a row can show
 * who is doing something without a second request. Optional because it isn't a
 * stored column and the clients' optimistic rows don't build one.
 */
export const AssigneeIdentitySchema = z.object({
  id: z.uuidv7(),
  name: z.string(),
  handle: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});

// Full task schema (database representation)
export const TaskSchema = CreateTaskSchema.extend({
  id: z.uuidv7(),
  userId: z.uuidv7(),
  projectId: z.uuidv7().nullable(),
  milestoneId: z.uuidv7().nullable(),
  parentTaskId: z.uuidv7().nullable(),
  assigneeId: z.uuidv7().nullable(),
  assignee: AssigneeIdentitySchema.nullable().optional(),
  /**
   * Direct-child subtask progress, attached by the list endpoints. Optional for the same
   * reason as `assignee`: neither is a stored column and the clients' optimistic rows don't
   * build one. Both are absent when a task has no subtasks, so the common row costs nothing.
   *
   * The phone used to count these itself by scanning every task it had loaded, which only
   * works while a screen holds the whole table. A list scoped to one project, or to the next
   * seven days, doesn't contain a task's children.
   */
  subtaskTotal: z.number().optional(),
  subtaskCompleted: z.number().optional(),
  description: z.string().nullable(),
  status: z.enum(TASK_STATUS_VALUES),
  priority: z.number().min(PRIORITY_MIN).max(PRIORITY_MAX),
  position: z.number().nullable(),
  taskNumber: z.number().nullable(),
  /** Identifiers this task used to answer to, oldest first. Appended on a move. */
  previousIdentifiers: z.array(z.string()).default([]),
  captureContext: CaptureContextSchema.nullable().optional(),
  captureRevision: z.number().int().optional(),
  dueDatePrecision: z.enum(['date', 'time']).nullable().optional(),
  dueTimeZone: z.string().nullable().optional(),
  completedAt: z.coerce.date().nullable(),
  deletedAt: z.coerce.date().nullable().optional(),
  deletedBy: z.uuid().nullable().optional(),
  deletionBatchId: z.uuid().nullable().optional(),
  dueDate: z.coerce.date().nullable(),
  reminderAt: z.coerce.date().nullable(),
  recurringFrequency: z.enum(RECURRING_FREQUENCY_VALUES).nullable(),
  recurrenceAnchor: z.iso.date().nullable().optional(),
  recurrenceVersion: z.number().int().optional(),
  currentOccurrenceId: z.uuid().nullable().optional(),
  reviewedAt: z.coerce.date().nullable(),
  activeTimerStartedAt: z.coerce.date().nullable(),
  totalElapsedSeconds: z.number(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

// Partial schema for updates - allows null for clearable fields.
// NOTE: status/priority must override CreateTaskSchema's `.default()` here.
// `.partial()` makes fields optional but does NOT strip defaults, so without
// these overrides an update that omits status/priority would inject
// status:'pending' and priority:500 and silently clobber the stored values.
export const UpdateTaskSchema = CreateTaskSchema.omit({ id: true, captureContext: true })
  .partial()
  .extend({
  projectId: z.uuidv7().nullable().optional(),
  milestoneId: z.uuidv7().nullable().optional(),
  parentTaskId: z.uuidv7().nullable().optional(),
  assigneeId: z.uuidv7().nullable().optional(),
  description: z.string().nullable().optional(),
  status: z.enum(TASK_STATUS_VALUES).optional(),
  priority: z.number().min(PRIORITY_MIN).max(PRIORITY_MAX).optional(),
  dueDate: z.coerce.date().nullable().optional(),
  reminderAt: z.coerce.date().nullable().optional(),
  recurringFrequency: z.enum(RECURRING_FREQUENCY_VALUES).nullable().optional(),
});
