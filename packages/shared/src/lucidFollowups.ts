import { z } from 'zod';
import { LucidSourceSchema } from './lucidInvocations.js';
import { RecurrenceTimeZoneSchema } from './recurrence.js';

export const FollowupConditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  z.object({ kind: z.literal('reply'), userId: z.uuid() }).strict(),
  z.object({ kind: z.literal('task_completed'), taskId: z.uuid() }).strict(),
]);
export const FollowupStateSchema = z.enum([
  'needs_details',
  'scheduled',
  'delivered',
  'resolved',
  'cancelled',
  'unavailable',
  'expired',
]);
export const LucidFollowupSchema = z.object({
  id: z.uuid(),
  invokerId: z.uuid(),
  revision: z.number().int().nonnegative(),
  state: FollowupStateSchema,
  kind: z.enum(['reminder', 'draft']),
  source: LucidSourceSchema.nullable(),
  text: z.string().max(4000).nullable(),
  condition: FollowupConditionSchema.nullable(),
  scheduledAt: z.string().nullable(),
  timeZone: z.string().nullable(),
  detail: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export const SaveLucidFollowupSchema = z
  .object({
    commandId: z.uuid(),
    revision: z.number().int().nonnegative(),
    source: LucidSourceSchema,
    kind: z.enum(['reminder', 'draft']),
    text: z.string().trim().min(1).max(4000),
    condition: FollowupConditionSchema,
    localDate: z.iso.date(),
    localTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    timeZone: RecurrenceTimeZoneSchema,
  })
  .strict();
export type FollowupCondition = z.infer<typeof FollowupConditionSchema>;
export type LucidFollowup = z.infer<typeof LucidFollowupSchema>;
export type SaveLucidFollowup = z.infer<typeof SaveLucidFollowupSchema>;
