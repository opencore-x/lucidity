import { z } from 'zod';
import {
  AutomationPlanInputSchema,
  AutomationPlanSchema,
  AutomationPlanStateSchema,
  AutomationRunDataSchema,
  AutomationRunSeriesSchema,
  AutomationSeriesSchema,
  AutomationRunEventSchema,
  AutomationRunActionSchema,
  AutomationChatPostSchema,
} from './automationPlan.js';

const id = z.string().min(1).max(120);
const parseUrl = (value: string) => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};
const httpsUrl = z
  .string()
  .url()
  .max(2000)
  .refine((value) => {
    const url = parseUrl(value);
    return url?.protocol === 'https:' && !url.username && !url.password;
  }, 'Use an HTTPS link without credentials');
const isFigmaFile = (value: string) => {
  const url = parseUrl(value);
  return (
    !!url &&
    !url.port &&
    /^(www\.)?figma\.com$/.test(url.hostname) &&
    /^\/(design|file)\/[a-zA-Z0-9_-]+(?:\/|$)/.test(url.pathname)
  );
};
export const AutomationScheduleSchema = z.object({
  frequency: z
    .enum(['manual', 'daily', 'weekdays', 'weekly', 'monthly', 'interval'])
    .default('weekly'),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default('10:00'),
  dayOfWeek: z.number().int().min(0).max(6).default(0),
  // Stops at 28 so a monthly job runs every month instead of skipping the short ones.
  dayOfMonth: z.number().int().min(1).max(28).optional(),
  everyHours: z
    .number()
    .int()
    .refine(
      (value) => [1, 2, 3, 4, 6, 8, 12].includes(value),
      'Choose 1, 2, 3, 4, 6, 8 or 12 hours',
    )
    .default(4),
  timezone: z
    .string()
    .min(1)
    .max(100)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }, 'Use an IANA timezone such as Asia/Kolkata'),
});
export const DeckDesignerInputSchema = z
  .object({
    workflow: z.literal('ui-designer').default('ui-designer'),
    name: z.string().trim().min(1).max(100).default('UI designer'),
    repoId: id.optional(),
    pinterestUrl: httpsUrl
      .refine((value) => {
        const url = parseUrl(value);
        return (
          !!url &&
          !url.port &&
          /^((www|[a-z]{2})\.)?pinterest\.com$/.test(url.hostname) &&
          /^\/[\w-]+\/[\w-]+\/?$/.test(url.pathname) &&
          !['search', 'pin', 'ideas', 'today', 'login', 'business'].includes(
            url.pathname.split('/')[1]!,
          )
        );
      }, 'Use a full Pinterest board link')
      .optional(),
    figmaUrl: httpsUrl.refine(isFigmaFile, 'Use a Figma Design file link'),
    brief: z.string().trim().min(1).max(8000),
    provider: z.enum(['claude', 'codex']).default('codex'),
    model: z.string().min(1).max(150).default('default'),
    maxDirections: z.number().int().min(1).max(3).default(3),
    timeoutMinutes: z.number().int().min(1).max(60).default(15),
    maxToolCalls: z.number().int().min(5).max(200).default(60),
    enabled: z.boolean().default(false),
    catchUp: z.enum(['skip', 'once']).default('skip'),
    schedule: AutomationScheduleSchema,
    guidance: z
      .object({ taste: z.string().max(20000), design: z.string().max(20000) })
      .optional(),
  })
  .strict();
export const AutomationSourceSchema = z.enum([
  'tasks',
  'journal',
  'notes',
  'repository',
  'github',
  'web',
]);
/** Both read from one repository: its files, or the open issues on its GitHub remote. */
export function usesRepository(sources: readonly z.infer<typeof AutomationSourceSchema>[]) {
  return sources.includes('repository') || sources.includes('github');
}
export const AgentAutomationInputSchema = z
  .object({
    workflow: z.literal('agent'),
    template: z
      .enum(['custom', 'daily-briefing', 'weekly-plan', 'notes-review'])
      .default('custom'),
    name: z.string().trim().min(1).max(100),
    brief: z.string().trim().min(1).max(8000),
    sources: z.array(AutomationSourceSchema).max(6).default([]),
    repoId: id.optional(),
    provider: z.enum(['claude', 'codex']).default('codex'),
    model: z.string().min(1).max(150).default('default'),
    timeoutMinutes: z.number().int().min(1).max(60).default(10),
    maxToolCalls: z.number().int().min(5).max(200).default(40),
    reviewRequired: z.boolean().default(true),
    enabled: z.boolean().default(false),
    catchUp: z.enum(['skip', 'once']).default('skip'),
    schedule: AutomationScheduleSchema,
  })
  .strict()
  .refine((input) => !usesRepository(input.sources) || !!input.repoId, {
    message: 'Choose a repository to use as a source',
    path: ['repoId'],
  });
export const AutomationInputSchema = z.union([
  AgentAutomationInputSchema,
  DeckDesignerInputSchema,
]);
export const AutomationJobSchema = z.object({
  id,
  kind: z.enum(['agent', 'deck-designer', 'builtin']),
  name: z.string(),
  enabled: z.boolean(),
  schedule: AutomationScheduleSchema,
  catchUp: z.enum(['skip', 'once']),
  pausedUntil: z.string().datetime().optional(),
  nextRunAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  input: AutomationInputSchema.optional(),
  configSignature: z.string().optional(),
  plan: AutomationPlanSchema.optional(),
  planState: AutomationPlanStateSchema.optional(),
  series: AutomationSeriesSchema.optional(),
});
export const DesignDirectionSchema = z.object({
  id: z.string().min(1).max(40),
  title: z.string().min(1).max(150),
  description: z.string().max(3000),
  figmaUrl: httpsUrl.refine(
    (value) =>
      isFigmaFile(value) && !!parseUrl(value)?.searchParams.get('node-id'),
    'Use a Figma node link',
  ),
  previewUrl: httpsUrl.optional(),
});
export const DesignResultSchema = z.object({
  outcome: z.enum(['ready', 'skipped', 'blocked']),
  summary: z.string().min(1).max(16000),
  directions: z.array(DesignDirectionSchema).max(3).default([]),
  tasteDraft: z.string().max(20000).optional(),
  designDraft: z.string().max(20000).optional(),
});
export const VisualObservationSchema = z.object({
  source: httpsUrl,
  summary: z.string().min(1).max(1600),
  materials: z.array(z.string().max(180)).max(8),
  colours: z.array(z.string().max(180)).max(8),
  typography: z.string().max(700),
  composition: z.string().max(700),
  dataAndControls: z.array(z.string().max(250)).max(10),
  transferableIdeas: z.array(z.string().max(350)).max(6),
});
export const VisualFamilySchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().min(1).max(1200),
  sources: z.array(httpsUrl).min(1).max(25),
  confidence: z.enum(['low', 'medium', 'high']),
});
export const ReferenceStudySchema = z.object({
  board: httpsUrl,
  coverage: z.literal('recent-public-sample'),
  discovered: z.number().int().nonnegative(),
  available: z.number().int().nonnegative(),
  studied: z.number().int().nonnegative(),
  reused: z.number().int().nonnegative(),
  unavailable: z.number().int().nonnegative(),
  families: z.array(VisualFamilySchema).max(8),
  observations: z.array(VisualObservationSchema).max(25),
});
export const DesignCritiqueSchema = z.object({
  verdict: z.enum(['pass', 'revise']),
  summary: z.string().min(1).max(4000),
  // One direction can contain several frames, plus owner-selected references.
  // This is screenshot evidence, not the (at most three) direction list.
  inspected: z.array(httpsUrl).min(1).max(40),
  // Persist extra evidence separately so older clients can still read the
  // original inspected field as the at-most-three proposal roots.
  additionalInspected: z.array(httpsUrl).max(40).optional(),
  references: z.array(httpsUrl).max(25),
  issues: z
    .array(
      z.object({
        directionId: z.string().max(40),
        issue: z.string().min(1).max(1000),
        change: z.string().min(1).max(1000),
      }),
    )
    .max(12),
});
export const AutomationRunSchema = z.object({
  id,
  jobId: id,
  jobName: z.string(),
  stage: z.enum([
    'agent',
    'taste',
    'design',
    'revision',
    'implementation',
    'builtin',
  ]),
  trigger: z.enum(['manual', 'scheduled', 'catch-up']),
  status: z.enum([
    'running',
    'needs_review',
    'approved',
    'archived',
    'completed',
    'skipped',
    'failed',
    'cancelled',
    'interrupted',
  ]),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().optional(),
  durationMs: z.number().optional(),
  costUsd: z.number().optional(),
  sessionId: z.string().optional(),
  summary: z.string().default(''),
  cancelRequested: z.boolean().optional(),
  workflow: z.object({
    version: z.number().int(),
    attempts: z.number().int(),
    possibleAdditionalCost: z.boolean(),
    steps: z.array(z.object({
      key: z.string(),
      status: z.enum(['running', 'completed', 'uncertain', 'failed']),
      attempts: z.number().int(),
      error: z.string().optional(),
    })),
  }).optional(),
  error: z.string().optional(),
  parentRunId: id.optional(),
  input: AutomationInputSchema.optional(),
  plan: AutomationPlanSchema.optional(),
  data: AutomationRunDataSchema.optional(),
  series: AutomationRunSeriesSchema.optional(),
  event: AutomationRunEventSchema.optional(),
  actions: z.array(AutomationRunActionSchema).optional(),
  chatPost: AutomationChatPostSchema.optional(),
  acknowledgedAt: z.string().datetime().optional(),
  directions: z.array(DesignDirectionSchema).default([]),
  tasteDraft: z.string().optional(),
  designDraft: z.string().optional(),
  guidance: z.object({ taste: z.string(), design: z.string() }).optional(),
  referenceStudy: ReferenceStudySchema.optional(),
  critiques: z.array(DesignCritiqueSchema).max(2).optional(),
  selectedDirectionId: z.string().optional(),
  branch: z.string().optional(),
  pullRequestUrl: httpsUrl.optional(),
  feedback: z
    .array(z.object({ at: z.string().datetime(), text: z.string().max(8000) }))
    .default([]),
});
export const AutomationCommandSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save'),
    jobId: id.optional(),
    input: AutomationInputSchema,
  }),
  z.object({
    action: z.literal('schedule'),
    jobId: id,
    schedule: AutomationScheduleSchema,
  }),
  z.object({
    action: z.literal('enable'),
    jobId: id,
    enabled: z.boolean(),
    pausedUntil: z.string().datetime().optional(),
  }),
  z.object({
    action: z.literal('run'),
    jobId: id,
    stage: z.enum(['taste', 'design', 'agent']).default('design'),
  }),
  z.object({ action: z.literal('cancel'), runId: id }),
  z.object({
    action: z.literal('review'),
    runId: id,
    decision: z.enum(['approve', 'archive']),
    directionId: z.string().max(40).optional(),
  }),
  z.object({
    action: z.literal('revise'),
    runId: id,
    feedback: z.string().trim().min(1).max(8000),
  }),
  z.object({ action: z.literal('implement'), runId: id }),
  z.object({ action: z.literal('save-guidance'), runId: id }),
  z.object({ action: z.literal('acknowledge'), runId: id }),
  z.object({ action: z.literal('plan'), jobId: id, plan: AutomationPlanInputSchema.nullable() }),
  // Only asks the computer to collect a grant; the grant itself comes from the API.
  z.object({
    action: z.literal('approve-plan'),
    jobId: id,
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    enable: z.boolean().optional(),
  }),
]);
export const AutomationSnapshotSchema = z.object({
  jobs: z.array(AutomationJobSchema),
  runs: z.array(AutomationRunSchema),
  pendingRuns: z
    .array(
      z.object({
        id,
        jobName: z.string(),
        jobId: id.optional(),
        status: z.enum(['running', 'needs_review', 'failed', 'interrupted']),
        startedAt: z.string().datetime(),
      }),
    )
    .default([]),
  nextBefore: z.string().optional(),
  scheduledWork: z.boolean(),
  connections: z.object({ figma: z.boolean(), pinterest: z.boolean() }),
  computerName: z.string().optional(),
  supportedSources: z.array(AutomationSourceSchema).optional(),
  message: z.string().optional(),
  runId: z.string().optional(),
  jobId: z.string().optional(),
});
export type AutomationSchedule = z.infer<typeof AutomationScheduleSchema>;
export type DeckDesignerInput = z.infer<typeof DeckDesignerInputSchema>;
export type AgentAutomationInput = z.infer<typeof AgentAutomationInputSchema>;
export type AutomationInput = z.infer<typeof AutomationInputSchema>;
export type AutomationSource = z.infer<typeof AutomationSourceSchema>;
export type AutomationJob = z.infer<typeof AutomationJobSchema>;
export type AutomationRun = z.infer<typeof AutomationRunSchema>;
export type AutomationCommand = z.infer<typeof AutomationCommandSchema>;
export type AutomationSnapshot = z.infer<typeof AutomationSnapshotSchema>;
export type DesignResult = z.infer<typeof DesignResultSchema>;

export function isDesignerInput(
  input: AutomationInput,
): input is DeckDesignerInput {
  return input.workflow === 'ui-designer';
}
