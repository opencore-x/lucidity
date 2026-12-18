import { z } from 'zod';
import { ProviderAccountIdSchema, ProviderAccountSchema } from './providerAccounts.js';
import { AiUsageSchema } from './aiUsage.js';

const key = z.object({ provider: ProviderAccountSchema.shape.provider, id: ProviderAccountIdSchema }).strict();
export type UsageAccountKey = z.infer<typeof key>;

// Only the daemon can resolve a checkout, ownership, routing or provider home.
export const AccountUsageQuerySchema = z.object({
  repoId: z.string().min(1),
  workerId: z.string().uuid().optional(),
  provider: key.shape.provider,
  inspect: key.optional(),
}).strict();
export type AccountUsageQuery = z.infer<typeof AccountUsageQuerySchema>;

const summary = key.extend({ label: ProviderAccountSchema.shape.label, isDefault: z.boolean() });
export type UsageAccount = z.infer<typeof summary>;
export const AccountUsageResultSchema = z.object({
  active: summary,
  others: z.array(summary),
  required: z.boolean(),
  ownershipConflict: z.literal(true).optional(),
  reading: z.discriminatedUnion('state', [
    key.extend({ state: z.literal('available'), data: AiUsageSchema }),
    key.extend({ state: z.enum(['signed-out', 'unverified', 'unavailable']) }),
  ]),
}).strict().refine(({ active, others, required, ownershipConflict, reading }) =>
  (!ownershipConflict || required) &&
  (!required || !others.length) &&
  [active, ...others].some(a => a.provider === reading.provider && a.id === reading.id) &&
  (reading.state !== 'available' || (reading.provider === reading.data.provider && reading.data.status === 'available')));
export type AccountUsageResult = z.infer<typeof AccountUsageResultSchema>;
