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
export const AutomationPlanInputSchema = z
  .object({ script: AutomationScriptSchema.optional() })
  .strict()
  .refine((plan) => !!plan.script, 'Add something for this automation to do');
/** Read side. Kinds added later must not make an older app reject the snapshot. */
export const AutomationPlanSchema = z.object({
  script: z
    .object({ runtime: z.string(), source: z.string(), timeoutSeconds: z.number() })
    .optional(),
});
export const AutomationPlanStateSchema = z.object({
  hash: z.string(),
  needsApproval: z.boolean(),
  approvedAt: z.string().datetime().optional(),
});
export const AutomationRunDataSchema = z.object({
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

export const planNeedsApproval = (plan: AutomationPlan | undefined) => !!plan?.script;

/**
 * The exact text whose SHA-256 a person approves. The app hashes what it showed and the computer
 * hashes what it is about to run, so both must build it the same way.
 */
export function automationApprovalContent(
  input: { brief: string; sources?: readonly string[]; repoId?: string },
  plan: AutomationPlan,
): string {
  return JSON.stringify({
    version: 1,
    brief: input.brief,
    sources: [...(input.sources ?? [])].sort(),
    repoId: input.repoId ?? null,
    script: plan.script
      ? {
          runtime: plan.script.runtime,
          source: plan.script.source,
          timeoutSeconds: plan.script.timeoutSeconds,
        }
      : null,
  });
}
