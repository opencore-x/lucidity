import { z } from 'zod';

export const RELAY_CODE_CONTROLLER_TYPE = 'relay_code_controller';
export const RELAY_CODE_CONTROLLER_MS = 35_000;

const identity = z.string().min(1).max(128);

/** Relay-to-daemon only, on the registered socket that issued the readiness nonce.
 * A controller observation carries identity, not permission to submit a Code turn. */
export const RelayCodeControllerSchema = z.strictObject({
  type: z.literal(RELAY_CODE_CONTROLLER_TYPE),
  nonce: z.uuid(),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  accountId: identity,
  computerId: identity,
  protocol: z.number().int().positive(),
  controller: z.strictObject({
    deviceId: z.uuid(),
    generation: z.uuid(),
    expiresAt: z.number().int().positive(),
  }).nullable(),
});

export type RelayCodeControllerState = z.infer<typeof RelayCodeControllerSchema>;
