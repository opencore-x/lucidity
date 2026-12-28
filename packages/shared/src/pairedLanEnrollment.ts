import { z } from 'zod';
import { HOST_WRITE_WORKTREES, HostWriteWorktreeSchema } from './hostWriteControl.js';
import { PairedLanBindingSchema, pairedLanTarget } from './pairedLanReads.js';

export const PAIRED_LAN_ENROLLMENT_PATH = '/api/paired-lan-enrollment';
export const PAIRED_LAN_CONTROL_REQUEST_BYTES = 28 * 1024;
export const PAIRED_LAN_ENROLLMENT_WINDOW_MS = 90_000;
/** How long a paired device may keep reading without reaching the server. Swift carries its own copy. */
export const PAIRED_LAN_LEASE_MS = 24 * 60 * 60_000;
/** A reachable server replaces a lease this old, so an outage starts with most of a day left. */
export const PAIRED_LAN_RENEW_AFTER_MS = 60 * 60_000;
/** How far ahead of the reader's clock a challenge or lease may be stamped. */
export const PAIRED_LAN_CLOCK_SKEW_MS = 60_000;

const instant = z.int().positive();
const release = z.string().min(1).max(120);
const id = z.uuid();
const bytes = (max: number) => z.string().min(4).max(max).regex(/^[A-Za-z0-9+/]+={0,2}$/);
export const LanPeer = PairedLanBindingSchema.shape.scope.extend({
  accountId: z.string().min(1).max(128),
  deviceId: z.string().min(1).max(128),
  computerId: z.string().min(1).max(128),
});
export const LanReadPermission = z.strictObject({
  settings: z.literal(true).optional(),
  history: z.strictObject({ repoId: z.string().min(1).max(300), revision: z.string().min(1).max(256),
    workerId: z.uuidv7().optional() }).optional(),
}).refine(value => !!(value.settings || value.history));
/** What a lease holds. `conversations` stands in place of one repository and revision, and the
 * computer checks each conversation as it is read. */
export const LanReadGrant = z.strictObject({ ...LanReadPermission.shape, conversations: z.literal(true).optional() })
  .refine(value => value.conversations ? !value.history : !!(value.settings || value.history));
/** The Workers a lease may send to. A read permission never implies one. */
export const LanWritePermission = z.strictObject({
  worktrees: z.array(HostWriteWorktreeSchema).min(1).max(HOST_WRITE_WORKTREES),
  // The list travels in control requests and replies, which are capped at PAIRED_LAN_CONTROL_REQUEST_BYTES.
}).refine(value => JSON.stringify(value.worktrees).length <= 12 * 1024);
export const LanOffer = z.strictObject({
  computerId: LanPeer.shape.computerId,
  release,
  publicKey: bytes(180),
  read: LanReadPermission,
  write: LanWritePermission.optional(),
  /** Asks for every current conversation instead of the one in `read`, which a computer that does
   * not allow it still grants. */
  conversations: z.literal(true).optional(),
});
export const LanPair = z.strictObject({
  peer: LanPeer,
  deviceRecord: id,
  generation: z.string().regex(/^[a-f0-9]{64}$/),
  clientRelease: release,
  daemonRelease: release,
});
export const LanSelfRevocation = LanPair.pick({ deviceRecord: true, generation: true }).extend({
  code: z.literal('PAIRED_LAN_REVOKED'),
});
export const LanChallenge = z.strictObject({
  id,
  pair: LanPair,
  offer: LanOffer,
  issuedAt: instant,
  deadline: instant,
  /** Named by the control plane for a write offer: this device as the relay names it when it holds Code control. */
  controllerDeviceId: id.optional(),
});
export const LanProof = z.strictObject({ signature: bytes(112) });
export const LanRequest = LanChallenge.extend(LanProof.shape);
export const LanEndpoint = z.strictObject({
  hostname: z.string().max(253), port: z.int().min(1).max(65535),
  serviceName: z.string().min(1).max(63).optional(),
}).refine(value => {
  try { return pairedLanTarget(value).hostname === value.hostname; } catch { return false; }
});
export const LanLease = z.strictObject({
  id,
  issuedAt: instant,
  expiresAt: instant,
  read: LanReadGrant,
  write: LanWritePermission.optional(),
});
export const LanEnrollment = z.strictObject({
  pair: LanPair,
  endpoint: LanEndpoint,
  /** Public DER certificates only. The server leaf is the pin. */
  server: bytes(8192),
  anchor: bytes(8192),
  client: bytes(8192),
  lease: LanLease,
});
export type LanReadGrant = z.infer<typeof LanReadGrant>;
export type LanPair = z.infer<typeof LanPair>;
export type LanChallenge = z.infer<typeof LanChallenge>;
export type LanEnrollment = z.infer<typeof LanEnrollment>;
export type LanOffer = z.infer<typeof LanOffer>;
export type LanRequest = z.infer<typeof LanRequest>;

export function sameLanPair(a: LanPair, b: LanPair) {
  return a.peer.accountId === b.peer.accountId && a.peer.deviceId === b.peer.deviceId &&
    a.peer.computerId === b.peer.computerId && a.peer.protocol === b.peer.protocol &&
    a.generation === b.generation && a.deviceRecord === b.deviceRecord &&
    a.clientRelease === b.clientRelease && a.daemonRelease === b.daemonRelease;
}

export function sameLanRead(a: LanReadGrant, b: LanReadGrant) {
  return a.settings === b.settings && a.conversations === b.conversations && a.history?.repoId === b.history?.repoId &&
    a.history?.revision === b.history?.revision && a.history?.workerId === b.history?.workerId;
}

export function sameLanWrite(a: LanOffer['write'], b: LanOffer['write']) {
  return a?.worktrees.length === b?.worktrees.length && (a?.worktrees ?? []).every((item, index) =>
    item.repoId === b!.worktrees[index]!.repoId && item.workerId === b!.worktrees[index]!.workerId);
}

/** A host may grant less than was asked, but only the Settings part alone. It may grant every
 * conversation only to a device that asked for that. */
export function grantsLanRead(asked: LanOffer['read'], granted: LanReadGrant, conversations?: true) {
  return sameLanRead(asked, granted) || (!!asked.settings && sameLanRead({ settings: true }, granted)) ||
    (!!conversations && !!granted.conversations && !granted.history && granted.settings === asked.settings);
}

/** Canonical UTF-8 message signed with the private half of the TLS client key. A read offer signs the
 * same bytes as before writes existed. */
export function lanProofMessage(challenge: LanChallenge) {
  const { id, pair, offer, issuedAt, deadline, controllerDeviceId } = challenge;
  const { peer, generation, deviceRecord, clientRelease, daemonRelease } = pair;
  return JSON.stringify(['lucidity-paired-lan-enrollment-v1', id, peer.accountId, peer.deviceId, peer.computerId,
    peer.protocol, generation, deviceRecord, clientRelease, daemonRelease, offer.publicKey,
    offer.read.settings ?? false, offer.read.history?.repoId ?? null, offer.read.history?.revision ?? null,
    offer.read.history?.workerId ?? null, issuedAt, deadline,
    ...(offer.write ? [controllerDeviceId ?? null, offer.write.worktrees.map(item => [item.repoId, item.workerId])] : []),
    ...(offer.conversations ? ['conversations'] : [])]);
}

const leaseDeadlines = new Map<string, number>();

/** Whether a lease is still running. What remains at the first look is also counted on the monotonic
 * clock, so setting the wall clock back cannot extend it while this process lives. */
export function pairedLanLeaseLive(lease: Pick<LanEnrollment['lease'], 'id' | 'issuedAt' | 'expiresAt'>,
  now = Date.now(), elapsed = performance.now()) {
  if (lease.expiresAt <= now) return false;
  const key = lease.id + ':' + lease.expiresAt;
  const deadline = leaseDeadlines.get(key) ?? elapsed + Math.min(lease.expiresAt - now, lease.expiresAt - lease.issuedAt);
  leaseDeadlines.set(key, deadline);
  return elapsed < deadline;
}
