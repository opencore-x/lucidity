import { z } from 'zod';
import { ComputerClientSchema } from './releaseCompatibility.js';

export const DoctorRequestSchema = z.object({
  type: z.literal('doctor_ensure'), protocol: z.literal(1),
  id: z.uuidv7(), computerId: z.string().min(1).max(128),
  capability: z.literal('shell-commands'),
}).strict();
export const DoctorRelayRequestSchema = DoctorRequestSchema.extend({
  accountId: z.string().min(1).max(128), ...ComputerClientSchema.shape,
}).strict();
export const DoctorProgressSchema = DoctorRelayRequestSchema.extend({
  phase: z.enum(['preparing', 'waiting_for_work', 'restarting', 'verifying', 'ready', 'needs_action']),
  problem: z.enum(['no_release', 'verification', 'network', 'startup', 'unknown_client', 'live_capability', 'identity']).optional(),
}).strict();
export type DoctorRequest = z.infer<typeof DoctorRequestSchema>;
export type DoctorRelayRequest = z.infer<typeof DoctorRelayRequestSchema>;
export type DoctorProgress = z.infer<typeof DoctorProgressSchema>;
export const DOCTOR_SHELL_FEATURES = ['shell-commands', 'shell-receipts'] as const;
