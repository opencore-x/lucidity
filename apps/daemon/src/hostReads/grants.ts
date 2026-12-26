import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  HostReadEvidenceSchema, HOST_READ_CONTROL_MS, SAME_HOST_OFFLINE_READ_MS, type HostReadEvidence,
} from '@lucidity/shared';
import { assertPrivateControlPath } from '../updates/privateControlPath.js';
import {
  OfflineReadDenied, type OfflineReadPeer, type OfflineReadSession, type SameHostReadScope,
} from '../scopedReads.js';

const identity = z.string().min(1).max(256);
const peerSchema = z.strictObject({
  accountId: identity, deviceId: identity, computerId: identity, protocol: z.number().int().positive(),
});
const scopeSchema = z.strictObject({
  settings: z.literal(true).optional(), conversations: z.literal(true).optional(),
}).refine(value => value.settings || value.conversations) satisfies z.ZodType<SameHostReadScope>;
const enrollmentSchema = z.strictObject({ peer: peerSchema, binding: identity, validUntil: z.number().int().positive() });
const hexToken = /^[a-f0-9]{64}$/;
const recordSchema = enrollmentSchema.extend({
  version: z.literal(2), id: z.uuid(), digest: z.string().regex(hexToken),
  issuedAt: z.number().int().nonnegative(), expiresAt: z.number().int().positive(),
  scope: scopeSchema,
  relay: HostReadEvidenceSchema.optional(),
});
type Record = z.infer<typeof recordSchema>;
const retirementLimit = 32;
const retirementsSchema = z.array(z.strictObject({
  id: z.uuid(), digest: z.string().regex(hexToken), expiresAt: z.number().int().positive(),
})).max(retirementLimit);
type Retirements = z.infer<typeof retirementsSchema>;
const earlierSchema = z.object({ version: z.literal(1), retired: retirementsSchema.optional() });
const storedSchema = z.union([
  recordSchema.extend({ retired: retirementsSchema.optional() }),
  z.strictObject({ retired: retirementsSchema }),
]);

export type HostReadEnrollment = z.infer<typeof enrollmentSchema>;
export type HostReadScope = z.infer<typeof scopeSchema>;
export type HostReadLocalBinding = Pick<HostReadEvidence, 'host' | 'computerId' | 'version' | 'protocol'> &
  Partial<Pick<HostReadEvidence, 'hostProof'>>;

const fileLimit = 16_384;
const digest = (token: string) => createHash('sha256').update(token).digest();
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

export async function privateDirectory(directory: string) {
  await assertPrivateControlPath(dirname(directory), true, true);
  await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
  await assertPrivateControlPath(directory, true);
}

async function readRecord(file: string) {
  try { await lstat(file); } catch (error) { if (missing(error)) return; throw error; }
  const before = await assertPrivateControlPath(file, false);
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (info.dev !== before.dev || info.ino !== before.ino || info.size > fileLimit)
      throw Error('Invalid host read grant file.');
    const data = Buffer.alloc(fileLimit + 1);
    const { bytesRead } = await handle.read(data, 0, data.length, 0);
    if (bytesRead !== info.size) throw Error('Invalid host read grant file length.');
    const value: unknown = JSON.parse(data.subarray(0, bytesRead).toString('utf8'));
    // A grant in an earlier shape is dropped, keeping what it had already retired. Desktop enrolls again.
    const earlier = earlierSchema.safeParse(value);
    if (earlier.success) return { retired: earlier.data.retired ?? [], record: undefined, earlier: true };
    const { retired = [], ...saved } = storedSchema.parse(value);
    return { retired, record: 'peer' in saved ? saved : undefined, earlier: false };
  } finally { await handle.close(); }
}

/** Owned by the daemon holding the installation's daemon lease. There is one
 * active Desktop grant. Replacing it invalidates the preceding bearer.
 *
 * The caller supplies trusted local authority, keyed by this exact peer and
 * its verified pairing/release binding. Missing, changed or revoked state must
 * return undefined. Neither the local request nor this store establishes it.
 */
export class HostReadGrants {
  private writing: Promise<unknown> = Promise.resolve();
  private generation = 0;
  private readonly file: string;

  /** Captured before a control request leaves the daemon. */
  get revision() { return this.generation; }

  private constructor(
    readonly directory: string,
    private active: Record | undefined,
    private retired: Retirements,
    private readonly currentBinding: (peer: OfflineReadPeer) => string | undefined,
    private readonly now: () => number,
    private readonly local?: () => HostReadLocalBinding | undefined,
    private readonly allowed?: () => HostReadScope | undefined,
  ) {
    this.file = join(directory, 'grant.json');
  }

  static async open(options: {
    root: string;
    currentBinding(peer: OfflineReadPeer): string | undefined;
    now?: () => number;
    local?: () => HostReadLocalBinding | undefined;
    allowed?: () => HostReadScope | undefined;
  }) {
    const directory = join(options.root, 'offline-reads');
    // Directory fsync and the local UNIX transport are verified on macOS.
    if (process.platform !== 'darwin') throw Error('Host read storage is unavailable on this platform.');
    await privateDirectory(directory);
    const stored = await readRecord(join(directory, 'grant.json'));
    const record = stored?.record;
    const store = new HostReadGrants(directory, record, stored?.retired ?? [], options.currentBinding,
      options.now ?? Date.now, options.local, options.allowed);
    if (stored?.earlier || (record?.relay && (store.isRetired(record.relay) || !store.relayCurrent(record)))) await store.revoke();
    return store;
  }

  private change<T>(action: () => Promise<T>): Promise<T> {
    const next = this.writing.catch(() => {}).then(action);
    this.writing = next;
    return next;
  }

  private async syncDirectory() {
    const directory = await open(this.directory, 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  }

  private invalidate() {
    this.generation++;
    this.active = undefined;
  }

  private activate(record: Record) {
    this.generation++;
    this.active = record;
  }

  private isRetired(offer: HostReadEvidence) {
    const now = this.now();
    return this.retired.some(entry => (entry.id === offer.id || entry.digest === offer.tokenDigest) && entry.expiresAt > now);
  }

  private retire(offer?: HostReadEvidence) {
    const now = this.now();
    this.retired = this.retired.filter(entry => entry.expiresAt > now);
    if (offer && offer.expiresAt > now && !this.isRetired(offer))
      this.retired.push({ id: offer.id, digest: offer.tokenDigest, expiresAt: offer.expiresAt });
  }

  private async remove(offer = this.active?.relay) {
    this.invalidate();
    this.retire(offer);
    if (this.retired.length) await this.persist();
    else {
      await assertPrivateControlPath(this.directory, true);
      await unlink(this.file).catch(error => { if (!missing(error)) throw error; });
      await this.syncDirectory();
    }
    this.generation++;
  }

  /** The offer is only fresh for a few minutes; the grant it produced lasts longer. */
  private offerCurrent(evidence: HostReadEvidence, scope: HostReadScope) {
    return this.boundHere(evidence, scope) && evidence.expiresAt > this.now();
  }

  private relayCurrent({ relay, scope, expiresAt }: Record) {
    return !!relay && this.boundHere(relay, scope) && expiresAt > this.now() &&
      expiresAt <= relay.issuedAt + SAME_HOST_OFFLINE_READ_MS;
  }

  private boundHere(evidence: HostReadEvidence, scope: HostReadScope) {
    const local = this.local?.();
    return local?.host === evidence.host && local.computerId === evidence.computerId &&
      local.version === evidence.version && local.protocol === evidence.protocol &&
      (local.hostProof === undefined || local.hostProof === evidence.hostProof) &&
      (!this.allowed || isDeepStrictEqual(this.allowed(), scope)) &&
      evidence.issuedAt <= this.now() &&
      evidence.expiresAt - evidence.issuedAt <= HOST_READ_CONTROL_MS;
  }

  private async persist(record?: Record) {
    // An active bearer and its predecessors' retirements commit together.
    const saved = this.retired.length || !record ? { ...record, retired: retirementsSchema.parse(this.retired) } : record;
    await assertPrivateControlPath(this.directory, true);
    const temporary = join(this.directory, `grant-${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try {
        const info = await handle.stat();
        const verifiedFile = await assertPrivateControlPath(temporary, false);
        if (info.dev !== verifiedFile.dev || info.ino !== verifiedFile.ino) throw Error('Host read grant staging path changed.');
        await handle.writeFile(JSON.stringify(saved));
        await handle.sync();
      } finally { await handle.close(); }
      await rename(temporary, this.file);
      await this.syncDirectory();
    } finally { await unlink(temporary).catch(error => { if (!missing(error)) throw error; }); }
  }

  /** The HTTPS control client is the only caller for relay-issued grants.
   * The requested Desktop bearer stays on the holder; the relay sends its digest.
   */
  acceptRelay(input: HostReadEvidence, allowed: HostReadScope, expected: number, current: () => boolean) {
    const relay = HostReadEvidenceSchema.parse(input);
    const scope = scopeSchema.safeParse(allowed);
    return this.change(async () => {
      if (this.revision !== expected) return false;
      if (this.isRetired(relay)) return false;
      const valid = () => current() && scope.success && this.offerCurrent(relay, scope.data);
      if (!scope.success || !valid()) {
        await this.remove();
        return false;
      }
      const { accountId, computerId, deviceId, protocol, issuedAt, id, tokenDigest } = relay;
      const expiresAt = issuedAt + SAME_HOST_OFFLINE_READ_MS;
      const record = recordSchema.parse({ version: 2, id, digest: tokenDigest, issuedAt, expiresAt,
        validUntil: expiresAt, binding: id, peer: { accountId, computerId, deviceId, protocol }, scope: scope.data, relay });
      if (JSON.stringify(this.active) === JSON.stringify(record)) {
        // Compare the persisted representation, ignoring absent optional fields.
        // Fence older polls without disturbing the grant or its original expiry.
        this.generation++;
        return true;
      }
      const previous = this.active?.relay;
      this.retire(previous?.id === relay.id ? undefined : previous);
      // Reserve a slot for revoking the incoming offer. Never evict a live
      // retirement to make room for a new grant.
      if (this.isRetired(relay) || this.retired.length >= retirementLimit) {
        await this.remove();
        return false;
      }
      this.invalidate();
      try {
        await this.persist(record);
        if (valid()) {
          this.activate(record);
          return true;
        }
      } catch { /* Persistence may have reached rename before failing. */ }
      await this.remove(relay);
      return false;
    });
  }

  /** This is a daemon-only call site for verified enrollment. The socket does
   * not offer issuance. The verification snapshot may expire during persistence.
   */
  issue(enrollment: HostReadEnrollment, allowed: HostReadScope) {
    const verified = enrollmentSchema.parse(enrollment);
    const scope = scopeSchema.parse(allowed);
    return this.change(async () => {
      const issuedAt = this.now();
      const expiresAt = Math.min(verified.validUntil, issuedAt + SAME_HOST_OFFLINE_READ_MS);
      if (this.currentBinding(verified.peer) !== verified.binding || expiresAt <= issuedAt) throw new OfflineReadDenied();
      this.retire(this.active?.relay);
      this.invalidate();
      const token = randomBytes(32).toString('hex');
      const record = recordSchema.parse({ ...verified, version: 2, id: randomUUID(),
        digest: digest(token).toString('hex'), issuedAt, expiresAt, scope });
      await this.persist(record);
      if (this.currentBinding(verified.peer) !== verified.binding || this.now() >= expiresAt) throw new OfflineReadDenied();
      this.activate(record);
      return { peer: verified.peer, token, expiresAt };
    });
  }

  revoke(expected?: number) {
    return this.change(async () => {
      if (expected !== undefined && this.revision !== expected) return;
      await this.remove();
    });
  }

  async drain() { await this.writing; }

  /** Whether an accepted grant outlived its offer, so the relay no longer holds one for it. */
  offerLapsed() {
    return !!this.active?.relay && this.active.relay.expiresAt <= this.now();
  }

  relayAuthority(): Omit<OfflineReadPeer, 'deviceId'> | undefined {
    const record = this.active;
    if (!record?.relay || !this.relayCurrent(record)) return;
    const { accountId, computerId, protocol } = record.peer;
    return { accountId, computerId, protocol };
  }

  session(token: unknown): OfflineReadSession | undefined {
    const record = this.active;
    if (record?.relay && !this.relayCurrent(record)) {
      this.invalidate();
      void this.change(() => this.remove(record.relay)).catch(() => { /* The in-memory grant remains invalid. */ });
      return;
    }
    if (!record || typeof token !== 'string' || !hexToken.test(token) ||
        !timingSafeEqual(digest(token), Buffer.from(record.digest, 'hex'))) return;
    const now = this.now();
    if (record.issuedAt > now || record.expiresAt <= now || record.expiresAt > record.validUntil ||
        record.expiresAt - record.issuedAt > SAME_HOST_OFFLINE_READ_MS ||
        (!record.relay && this.currentBinding(record.peer) !== record.binding)) return;
    const peer = { ...record.peer };
    return { peer, compatible: true,
      lease: { ...peer, id: record.id, issuedAt: record.issuedAt, expiresAt: record.expiresAt, ...structuredClone(record.scope) } };
  }
}
