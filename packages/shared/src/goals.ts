import { z } from 'zod';
import {
  StudioDateSchema,
  studioLocalDate,
  shiftStudioDate,
} from './cardStudio.js';

export const GoalTimeZoneSchema = z
  .string()
  .max(100)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, 'Choose a valid time zone.');
export const GoalTimeframeSchema = z
  .object({
    start: StudioDateSchema,
    end: StudioDateSchema,
    precision: z.enum(['month', 'quarter', 'year', 'custom']),
    timeZone: GoalTimeZoneSchema,
  })
  .refine(
    (value) => value.end >= value.start,
    'The end must be on or after the start.',
  );
export type GoalTimeframe = z.infer<typeof GoalTimeframeSchema>;
export const GoalStatusSchema = z.enum([
  'active',
  'paused',
  'completed',
  'archived',
]);
export const GoalCadenceSchema = z.enum(['weekly', 'monthly', 'yearly']);
export type GoalCadence = z.infer<typeof GoalCadenceSchema>;
export const GoalInputSchema = z.object({
  title: z.string().trim().min(1).max(240),
  timeframe: GoalTimeframeSchema,
  status: GoalStatusSchema.default('active'),
  tracking: z.boolean().default(true),
  reviews: z
    .array(GoalCadenceSchema)
    .max(3)
    .default(['weekly', 'monthly'])
    .refine((values) => new Set(values).size === values.length),
});
export type GoalInput = z.infer<typeof GoalInputSchema>;
export const SaveGoalSchema = GoalInputSchema.extend({
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
});
export const GoalSchema = GoalInputSchema.extend({
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Goal = z.infer<typeof GoalSchema>;
export const GoalReferenceSchema = z.object({
  kind: z.enum(['task', 'project', 'habit', 'note']),
  id: z.uuid(),
});
export type GoalReference = z.infer<typeof GoalReferenceSchema>;
export const goalReferenceKey = (ref: GoalReference) => `${ref.kind}:${ref.id}`;
export const GoalLinkInputSchema = GoalReferenceSchema.extend({
  source: z.enum(['manual', 'ai']).default('manual'),
  reason: z.string().trim().min(1).max(240),
  state: z.enum(['active', 'rejected']).default('active'),
});
export const GoalLinkSchema = GoalLinkInputSchema.extend({
  title: z.string().nullable(),
  available: z.boolean(),
  updatedAt: z.iso.datetime(),
});
export type GoalLink = z.infer<typeof GoalLinkSchema>;
export const GoalEvidenceSchema = z.object({
  key: z.string(),
  reference: GoalReferenceSchema,
  at: z.iso.datetime(),
  kind: z.enum([
    'task_completed',
    'task_started',
    'task_reopened',
    'task_changed',
    'habit_check_in',
    'note_changed',
  ]),
  title: z.string().nullable(),
  available: z.boolean(),
});
export type GoalEvidence = z.infer<typeof GoalEvidenceSchema>;
export const GoalCheckSchema = z.object({
  key: z.string(),
  cadence: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  start: StudioDateSchema,
  end: StudioDateSchema,
  checkedAt: z.iso.datetime(),
  signal: z.enum(['moving', 'quiet', 'unknown']),
  summary: z.string(),
  evidence: z.array(GoalEvidenceSchema),
  references: z.array(GoalReferenceSchema),
  timeframe: GoalTimeframeSchema,
});
export type GoalCheck = z.infer<typeof GoalCheckSchema>;
export const GoalActionSchema = z.object({
  id: z.uuid(),
  goalId: z.uuid(),
  title: z.string(),
  instruction: z.string(),
  references: z.array(GoalReferenceSchema),
  status: z.enum([
    'proposed',
    'approved',
    'running',
    'completed',
    'cancelled',
    'failed',
  ]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  resultNoteId: z.uuid().nullable(),
  resultMarkdown: z.string().nullable(),
  error: z.string().nullable(),
});
export type GoalAction = z.infer<typeof GoalActionSchema>;
export const GoalDetailSchema = z.object({
  goal: GoalSchema,
  links: z.array(GoalLinkSchema),
  checks: z.array(GoalCheckSchema),
  actions: z.array(GoalActionSchema),
});
export type GoalDetail = z.infer<typeof GoalDetailSchema>;
export const GoalsSnapshotSchema = z.object({
  goals: z.array(GoalDetailSchema),
  refreshedAt: z.iso.datetime(),
});
export type GoalsSnapshot = z.infer<typeof GoalsSnapshotSchema>;

/** Date-only arithmetic deliberately ignores DST and the computer's current zone. */
export function goalDaysRemaining(
  timeframe: GoalTimeframe,
  now = new Date(),
): number {
  return Math.round(
    (Date.parse(timeframe.end) -
      Date.parse(studioLocalDate(now, timeframe.timeZone))) /
      86_400_000,
  );
}
export function goalPeriod(
  cadence: 'daily' | GoalCadence,
  today: string,
): { start: string; end: string; key: string } {
  StudioDateSchema.parse(today);
  let start = today,
    end = today;
  if (cadence === 'weekly') {
    const day = new Date(today + 'T12:00:00Z').getUTCDay();
    end = shiftStudioDate(today, -((day + 6) % 7) - 1);
    start = shiftStudioDate(end, -6);
  } else if (cadence === 'monthly') {
    end = shiftStudioDate(today.slice(0, 8) + '01', -1);
    start = end.slice(0, 8) + '01';
  } else if (cadence === 'yearly') {
    const year = Number(today.slice(0, 4)) - 1;
    start = `${year}-01-01`;
    end = `${year}-12-31`;
  }
  return { start, end, key: `${cadence}:${start}` };
}
/** Completed periods only, with no backlog flood after a computer wakes. */
export function dueGoalPeriods(
  goal: Goal,
  existing: readonly Pick<GoalCheck, 'key'>[],
  now = new Date(),
) {
  if (!goal.tracking || goal.status !== 'active') return [];
  const today = studioLocalDate(now, goal.timeframe.timeZone);
  if (today < goal.timeframe.start) return [];
  const created = studioLocalDate(
    new Date(goal.createdAt),
    goal.timeframe.timeZone,
  );
  return (['daily', ...goal.reviews] as const)
    .map((cadence) => ({ cadence, ...goalPeriod(cadence, today) }))
    .filter(
      (period) =>
        period.end >= created &&
        period.end >= goal.timeframe.start &&
        !existing.some((check) => check.key === period.key),
    );
}

export const GoalAnalysisSchema = z.object({
  links: z
    .array(GoalReferenceSchema.extend({ reason: z.string().max(240) }))
    .max(12),
  summary: z.string().trim().min(1).max(400),
  help: z
    .object({
      title: z.string().max(100),
      instruction: z.string().max(800),
      references: z.array(GoalReferenceSchema).min(1).max(12),
    })
    .nullable(),
});
export type GoalAnalysis = z.infer<typeof GoalAnalysisSchema>;

export const GoalCandidateSchema = GoalReferenceSchema.extend({
  title: z.string(),
  description: z.string().nullable(),
  updatedAt: z.iso.datetime().nullable(),
  status: z.string().nullable(),
  projectId: z.uuid().nullable(),
});
export type GoalCandidate = z.infer<typeof GoalCandidateSchema>;
export const GoalTrackingContextSchema = z.object({
  detail: GoalDetailSchema,
  candidates: z.array(GoalCandidateSchema),
  evidence: z.array(GoalEvidenceSchema),
  complete: z.boolean(),
});
export type GoalTrackingContext = z.infer<typeof GoalTrackingContextSchema>;
export const RecordGoalCheckSchema = z.object({
  revision: z.number().int().positive(),
  cadence: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  summary: z.string().trim().min(1).max(400),
  noteObservations: z
    .array(z.object({ id: z.uuid(), at: z.iso.datetime() }))
    .max(100)
    .default([]),
  notesAvailable: z.boolean().default(false),
  help: GoalAnalysisSchema.shape.help,
});
