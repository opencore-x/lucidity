import { z } from 'zod';

export const CONNECTION_HISTORY_DAYS = 15;
export const CONNECTION_HOUR_MS = 60 * 60_000;
const timestamp = z.number().int().nonnegative();

export const ConnectionHealthSchema = z.strictObject({
  computerId: z.string().min(1).max(300),
  sampledAt: timestamp,
  unstableUntil: timestamp.optional(),
  history: z.strictObject({
    observedFrom: timestamp,
    outages: z.array(z.strictObject({
      start: timestamp, end: timestamp,
      drop: z.boolean(),
      cause: z.enum(['unknown', 'sleep', 'daemon-restart', 'server-restart']),
    })).max(4200),
  }).optional(),
});
export type ConnectionHealth = z.infer<typeof ConnectionHealthSchema>;
