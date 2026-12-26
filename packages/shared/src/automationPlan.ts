/**
 * What an automation may do beyond reading its sources. It sits beside `AutomationInput`, never
 * inside it: released apps parse the input strictly and would reject the whole snapshot.
 */
import { z } from 'zod';

export const AUTOMATION_SCRIPT_RUNTIMES = ['node', 'shell', 'python'] as const;
export const AutomationScriptSchema = z.object({
  runtime: z.enum(AUTOMATION_SCRIPT_RUNTIMES),
  source: z.string().min(1).max(20000),
  timeoutSeconds: z.number().int().min(1).max(300).default(60),
});
/** Readings the computer takes about itself. They are not sources: the model never queries them. */
export const AUTOMATION_DATA = ['connection', 'disk', 'daemon'] as const;
export const AUTOMATION_DATA_LABELS: Record<(typeof AUTOMATION_DATA)[number], string> = {
  connection: 'Internet connection history',
  disk: 'Disk space',
  daemon: 'Lucidity daemon and worker status',
};
const cooldown = (minutes: number) => z.number().int().min(5).max(10080).default(minutes);
export const AutomationTriggerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('disk-below'), gigabytes: z.number().positive().max(100000), cooldownMinutes: cooldown(360) }).strict(),
  z.object({ kind: z.literal('connection-down'), minutes: z.number().int().min(1).max(1440), cooldownMinutes: cooldown(60) }).strict(),
  /** A GitHub release published in this repository. */
  z.object({ kind: z.literal('release'), repository: z.string().max(140).regex(/^[\w-][\w.-]*\/[\w-][\w.-]*$/), cooldownMinutes: cooldown(15) }).strict(),
  z.object({ kind: z.literal('task-overdue'), projectId: z.string().uuid().optional(), cooldownMinutes: cooldown(60) }).strict(),
]);
export const AutomationPlanInputSchema = z
  .object({
    data: z.array(z.enum(AUTOMATION_DATA)).max(AUTOMATION_DATA.length).default([]),
    script: AutomationScriptSchema.strict().optional(),
    /** The series ends at this time, or after this many scheduled runs, with a verdict on the last. */
    until: z.string().datetime({ offset: true }).optional(),
    maxRuns: z.number().int().min(1).max(366).optional(),
    triggers: z.array(AutomationTriggerSchema).max(4).optional(),
  })
  .strict()
  .refine((plan) => !!plan.script || !!plan.data.length || !!plan.until || !!plan.maxRuns ||
      !!plan.triggers?.length,
    'Add something for this automation to do');
/**
 * Read side. Kinds added later must not make an older app reject the snapshot, and unknown
 * fields are kept so a computer that does not understand them can refuse to run.
 */
export const AutomationPlanSchema = z.looseObject({
  data: z.array(z.string()).default([]),
  script: z
    .looseObject({ runtime: z.string(), source: z.string(), timeoutSeconds: z.number() })
    .optional(),
  until: z.string().datetime({ offset: true }).optional(),
  maxRuns: z.number().optional(),
  triggers: z.array(z.looseObject({ kind: z.string() })).optional(),
});
export const AutomationRunEventSchema = z.object({
  kind: z.string(),
  summary: z.string(),
  keys: z.array(z.string()),
});
export const AutomationSeriesSchema = z.object({
  since: z.string().datetime(),
  endedAt: z.string().datetime().optional(),
});
export const AutomationRunSeriesSchema = z.object({
  since: z.string().datetime(),
  index: z.number(),
  final: z.boolean(),
});
export const AutomationPlanStateSchema = z.object({
  hash: z.string(),
  /** Why a trigger could not be checked, so silence is not read as nothing having happened. */
  problem: z.string().optional(),
  needsApproval: z.boolean(),
  approvedAt: z.string().datetime().optional(),
});
export const AutomationRunDataSchema = z.object({
  window: z.object({ from: z.string().datetime(), to: z.string().datetime() }).optional(),
  connection: z
    .object({
      drops: z.number(),
      downSeconds: z.number(),
      longestSeconds: z.number(),
      daemonRestarts: z.number(),
      serverRestarts: z.number(),
      sleeps: z.number(),
      unknown: z.number(),
      /** Time in the window that cannot be judged: nothing recorded, or an outage of unclear cause. */
      unknownSeconds: z.number(),
      recordedFrom: z.string().datetime().optional(),
      outages: z.array(z.object({ at: z.string().datetime(), seconds: z.number() })),
    })
    .optional(),
  disk: z.object({ freeBytes: z.number(), totalBytes: z.number() }).optional(),
  daemon: z
    .object({
      version: z.string(),
      uptimeSeconds: z.number(),
      starts: z.number(),
      unexpectedStops: z.number(),
      running: z.number(),
      queued: z.number(),
    })
    .optional(),
  script: z
    .object({
      exitCode: z.number().nullable(),
      timedOut: z.boolean(),
      truncated: z.boolean(),
      output: z.string(),
      values: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
    })
    .optional(),
});

export type AutomationScript = z.infer<typeof AutomationScriptSchema>;
export type AutomationPlan = z.infer<typeof AutomationPlanSchema>;
export type AutomationPlanInput = z.infer<typeof AutomationPlanInputSchema>;
export type AutomationPlanState = z.infer<typeof AutomationPlanStateSchema>;
export type AutomationRunData = z.infer<typeof AutomationRunDataSchema>;
export type AutomationTrigger = z.infer<typeof AutomationTriggerSchema>;
export type AutomationRunEvent = z.infer<typeof AutomationRunEventSchema>;

export const planNeedsApproval = (plan: AutomationPlan | undefined) =>
  !!plan && (!!plan.script || !!plan.data?.length || !!plan.triggers?.length);

/** False when a plan holds anything this version does not understand. Such a plan must not run. */
export const isSupportedPlan = (plan: AutomationPlan) => AutomationPlanInputSchema.safeParse(plan).success;

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => [key, sorted(item)]))
      : value;

/**
 * The exact text whose SHA-256 a person approves. The app hashes what it showed and the computer
 * hashes what it is about to run, so both must build it the same way.
 *
 * Version 1 must stay byte for byte what it was, or approvals already given would lapse. Anything
 * else in a plan moves it to version 2, which covers every remaining field.
 */
export function automationApprovalContent(
  input: { brief: string; sources?: readonly string[]; repoId?: string },
  plan: AutomationPlan,
): string {
  const { data, script, until, maxRuns, triggers, ...unknown } = plan;
  const { runtime, source, timeoutSeconds, ...unknownScript } = script ?? {};
  const content = {
    version: 1,
    brief: input.brief,
    sources: [...(input.sources ?? [])].sort(),
    repoId: input.repoId ?? null,
    data: [...(data ?? [])].sort(),
    script: script ? { runtime, source, timeoutSeconds } : null,
  };
  if (!triggers?.length && !Object.keys(unknown).length &&
      !Object.keys(unknownScript).length)
    return JSON.stringify(content);
  return JSON.stringify({
    ...content,
    version: 2,
    ...(sorted({
      until: until ?? null,
      maxRuns: maxRuns ?? null,
      triggers: triggers ?? [],
      unknown,
      unknownScript,
    }) as object),
  });
}
