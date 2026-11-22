import { z } from 'zod';

const itemId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const PlanStatusSchema = z.enum(['planned', 'working', 'waiting', 'blocked', 'complete']);
export const PlanItemSchema = z.object({
  id: itemId,
  text: z.string().trim().min(1).max(240),
  status: PlanStatusSchema,
  evidence: z.string().trim().max(1200).optional(),
}).strict();
export const WorktreePlanSchema = z.object({
  revision: z.number().int().positive(), title: z.string().trim().min(1).max(120),
  retired: z.boolean(), items: z.array(PlanItemSchema).min(1).max(40),
  updatedAt: z.string(), updatedBy: z.enum(['agent', 'you']),
});
export type WorktreePlan = z.infer<typeof WorktreePlanSchema>;
export type PlanItem = z.infer<typeof PlanItemSchema>;
export const PlanUpdateSchema = z.object({
  mutationId: z.string().uuid(), revision: z.number().int().nonnegative(),
  title: z.string().trim().min(1).max(120).optional(), retired: z.boolean().optional(),
  /** Exact excerpt of a human request, required when an agent creates or resumes a plan. */
  request: z.string().trim().min(8).max(2000).optional(),
  upsert: z.array(PlanItemSchema.partial().required({ id: true })).max(40).optional(),
  remove: z.array(itemId).max(40).optional(), order: z.array(itemId).max(40).optional(),
}).strict();
export type PlanUpdate = z.infer<typeof PlanUpdateSchema>;
