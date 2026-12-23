import { z } from 'zod';

const identity = z.string().min(1).max(128);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const HOST_READ_CONTROL_PATH = '/api/host-read-control';
export const HOST_READ_CONTROL_MS = 5 * 60_000;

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
