import { z } from 'zod';

const identity = z.string().min(1).max(128);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const HOST_READ_CONTROL_PATH = '/api/host-read-control';
/** How long a relay offer may wait to be accepted by the host. */
export const HOST_READ_CONTROL_MS = 5 * 60_000;
/** How long an accepted same-Mac grant keeps working without renewal, counted from the last
 * offer the host accepted. A removal made on another device may not reach an offline Mac
 * until this runs out. Paired LAN reads have their own, shorter limit. */
export const SAME_HOST_OFFLINE_READ_MS = 24 * 60 * 60_000;

export const HostReadOfferSchema = z.strictObject({
  release: identity,
  tokenDigest: digest,
});

/** Only consumed from the authenticated HTTPS control response. */
export const HostReadEvidenceSchema = HostReadOfferSchema.extend({
  id: z.uuid(),
  accountId: z.uuid(),
  deviceId: identity,
  desktop: digest,
  desktopProof: digest,
  computerId: identity,
  host: digest,
  hostProof: digest,
  pairedAt: z.iso.datetime(),
  version: identity,
  protocol: z.number().int().positive(),
  issuedAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().positive(),
});
export type HostReadEvidence = z.infer<typeof HostReadEvidenceSchema>;
