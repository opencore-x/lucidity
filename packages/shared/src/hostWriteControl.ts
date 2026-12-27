import { z } from 'zod';
import { HostReadEvidenceSchema, HostReadOfferSchema } from './hostReadControl.js';

export const HOST_WRITE_CONTROL_PATH = '/api/host-write-control';
/** How long a same-Mac write grant lasts, counted from the offer the computer accepted. A removal
 * made on another device cannot reach a Mac that is offline, so this is the longest such a removal
 * can go unnoticed. Desktop renews every five minutes while online, which leaves at least ten
 * minutes of offline sending when the relay drops. */
export const SAME_HOST_OFFLINE_WRITE_MS = 15 * 60_000;
export const HOST_WRITE_RENEW_MS = 5 * 60_000;
export const HOST_WRITE_WORKTREES = 64;
/** The largest message, attachments included, taken over the same-Mac socket. A larger one uses the relay. */
export const DIRECT_SEND_LIMIT = 48 * 1024 * 1024;

export const HostWriteWorktreeSchema = z.strictObject({ repoId: z.string().min(1).max(300), workerId: z.uuidv7() });
export type HostWriteWorktree = z.infer<typeof HostWriteWorktreeSchema>;

const offered = {
  /** Names the authority asked for, so a read offer can never be read as a write offer. */
  scope: z.literal('code:write'),
  worktrees: z.array(HostWriteWorktreeSchema).min(1).max(HOST_WRITE_WORKTREES),
};
export const HostWriteOfferSchema = HostReadOfferSchema.extend(offered);

/** Only consumed from the authenticated HTTPS control response. */
export const HostWriteEvidenceSchema = HostReadEvidenceSchema.extend({
  ...offered,
  /** The identity the relay names when this Desktop holds Code control. */
  controllerDeviceId: z.uuid(),
});
export type HostWriteEvidence = z.infer<typeof HostWriteEvidenceSchema>;

const identity = z.string().min(1).max(300);
/** A frozen queued message, as sent over the same-Mac socket. */
export const HostWriteSendSchema = z.strictObject({
  id: z.uuidv7(), repoId: identity, workerId: z.uuidv7(), revision: identity,
  body: z.string().min(1).max(DIRECT_SEND_LIMIT), digest: z.string().regex(/^[a-f0-9]{64}$/),
});

export const HostWriteReplySchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('receipt'), value: z.strictObject({
    requestId: z.uuidv7(), state: z.enum(['accepted', 'missing', 'unavailable']),
    revision: identity, requestDigest: z.string().optional(),
  }) }),
  z.strictObject({ state: z.literal('unavailable') }),
  z.strictObject({ state: z.enum(['denied', 'review']), reason: z.string().min(1).max(500) }),
]);

/** Turns one `/output` request can follow. */
export const HOST_WRITE_OUTPUT_TURNS = 16;
/** Asks for what a worktree's turns have produced since a cursor. It runs nothing. */
export const HostWriteOutputSchema = HostWriteWorktreeSchema.extend({
  turns: z.array(z.strictObject({ id: z.uuidv7(), after: z.number().int().min(0) })).min(1).max(HOST_WRITE_OUTPUT_TURNS),
});
export type HostWriteOutput = z.infer<typeof HostWriteOutputSchema>;
export const HostWriteOutputReplySchema = z.strictObject({
  frames: z.array(z.looseObject({ requestId: z.uuidv7(), seq: z.number().int().positive() })),
});

/** Stop, steer, a queue action or an approval answer for a turn of one worktree. */
export const HostWriteActionSchema = HostWriteWorktreeSchema.extend({ request: z.record(z.string(), z.unknown()) });
/** The computer's own answer, the same one the relay carries. */
export const HostWriteActionReplySchema = z.looseObject({ kind: z.literal('control'), requestId: z.uuidv7(), accepted: z.boolean() });
