import { z } from 'zod';

export const AiUsageWindowSchema = z.object({
  id: z.string().min(1).max(160),
  label: z.string().min(1).max(120),
  usedPercent: z.number().finite().nonnegative().nullable(),
  windowMinutes: z.number().int().positive().nullable(),
  resetsAt: z.string().datetime().nullable(),
});
export type AiUsageWindow = z.infer<typeof AiUsageWindowSchema>;

export const AiUsageSchema = z.object({
  provider: z.enum(['fast-ai', 'claude', 'codex']),
  status: z.enum(['available', 'unavailable']),
  sampledAt: z.string().datetime(),
  windows: z.array(AiUsageWindowSchema).max(32),
});
export type AiUsage = z.infer<typeof AiUsageSchema>;
