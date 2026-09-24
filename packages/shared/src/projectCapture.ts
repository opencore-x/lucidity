import { z } from 'zod';

const text = (max: number) => z.string().trim().min(1).max(max);
const dueDate = z.string().datetime({ offset: true }).nullable();
const task = z.object({
  title: text(500),
  description: z.string().max(8000).nullable(),
  dueDate,
});

/** A bounded plan. No project/task exists until the API commits this whole bundle. */
export const ProjectCreationPlanSchema = z
  .object({
    name: text(255),
    description: z.string().max(8000).nullable(),
    organizationId: z.uuidv7().nullable(),
    tasks: z.array(task.extend({ subtasks: z.array(task).max(30) })).max(30),
  })
  .superRefine((plan, ctx) => {
    if (plan.tasks.reduce((n, item) => n + 1 + item.subtasks.length, 0) > 100)
      ctx.addIssue({
        code: 'custom',
        message: 'Create at most 100 tasks at a time.',
      });
  });
export type ProjectCreationPlan = z.infer<typeof ProjectCreationPlanSchema>;

export const ProjectPlanningContextSchema = z.object({
  capturedAt: z.string().datetime(),
  timeZone: text(100).refine((zone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, 'Choose a valid time zone.'),
  organizationId: z.uuidv7().nullable(),
  organizations: z
    .array(z.object({ id: z.uuidv7(), name: text(200), handle: text(100) }))
    .max(100),
});
export type ProjectPlanningContext = z.infer<
  typeof ProjectPlanningContextSchema
>;

export const ProjectPlanningResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ready'), plan: ProjectCreationPlanSchema }),
  z.object({ status: z.literal('clarify'), question: text(1000) }),
]);
export type ProjectPlanningResult = z.infer<typeof ProjectPlanningResultSchema>;

export const CreateProjectBundleSchema = z.object({
  /** Also the resulting project ID, making a lost-response retry idempotent. */
  operationId: z.uuidv7(),
  plan: ProjectCreationPlanSchema,
});

/** Only short labels take the manual path. Instructions/ambiguous prose need interpretation. */
export function projectInputNeedsPlanning(input: string): boolean {
  const value = input.trim();
  return (
    /[\r\n]/.test(value) ||
    value.length > 80 ||
    value.split(/\s+/).length > 6 ||
    /[.!?](?:\s|$)/.test(value) ||
    /^(?:(?:hey\s+\w+[, ]+)?(?:please\s+|can\s+you\s+|could\s+you\s+|i\s+(?:want|need)\s+|let['’]s\s+))?(?:create|add|make|start|set\s+up|plan|organize|organise)\b/i.test(
      value,
    ) ||
    /\b(?:called|named|call\s+it|sub\s*tasks?|tasks?\s+for|in\s+\S+|under\s+\S+)\b/i.test(
      value,
    )
  );
}

export function literalProjectPlan(
  name: string,
  organizationId: string | null,
): ProjectCreationPlan {
  return ProjectCreationPlanSchema.parse({
    name,
    organizationId,
    description: null,
    tasks: [],
  });
}
