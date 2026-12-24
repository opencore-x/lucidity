import { createHash, timingSafeEqual } from 'node:crypto';
import { HOST_READ_CONTROL_MS, HostWriteEvidenceSchema, SAME_HOST_OFFLINE_WRITE_MS, type HostWriteEvidence } from '@lucidity/shared';
import type { HostReadLocalBinding } from '../hostReads/grants.js';
import type { CodeHolder } from '../room/relayCodeController.js';

export type HostWriteGrant = HostWriteEvidence & {
  /** The grant's own end. The evidence's `expiresAt` only bounds how long the offer is fresh. */
  grantExpiresAt: number;
  /** The relay's controller tenure this grant belongs to. */
  controllerGeneration: string;
};

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** One write grant per daemon process, held only in memory, so a restart or an update ends it.
 * Only the daemon's own HTTPS control poll can add one. */
export class HostWriteGrants {
  private active?: HostWriteGrant;
  private changes = 0;
  /** Offers that were replaced or ended. The relay repeats a live offer, which must not revive one. */
  private readonly ended = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly options: {
    local(): HostReadLocalBinding | undefined;
    holder(): CodeHolder | undefined;
    now?: () => number;
  }) { this.now = options.now ?? Date.now; }

  /** Captured before a control request leaves the daemon. */
  get revision() { return this.changes; }

  private bound(evidence: HostWriteEvidence) {
    const local = this.options.local();
    return !!local && local.host === evidence.host && local.computerId === evidence.computerId &&
      local.version === evidence.version && local.protocol === evidence.protocol &&
      local.hostProof === evidence.hostProof;
  }

  private remove() {
    this.changes++;
    const { active } = this;
    this.active = undefined;
    for (const [id, expiresAt] of this.ended) if (expiresAt <= this.now()) this.ended.delete(id);
    if (active && active.expiresAt > this.now()) this.ended.set(active.id, active.expiresAt);
  }

  async revoke(expected?: number) {
    if (expected === undefined || expected === this.changes) this.remove();
  }

  offerLapsed() { return !!this.active && this.active.expiresAt <= this.now(); }

  async acceptRelay(input: unknown, _scope: unknown, expected: number, current: () => boolean) {
    if (this.changes !== expected) return false;
    const parsed = HostWriteEvidenceSchema.safeParse(input);
    const now = this.now();
    if (!parsed.success || !current() || !this.bound(parsed.data) || parsed.data.issuedAt > now ||
        parsed.data.expiresAt <= now || parsed.data.expiresAt - parsed.data.issuedAt > HOST_READ_CONTROL_MS) {
      this.remove();
      return false;
    }
    const offer = parsed.data;
    if (this.ended.has(offer.id)) return false;
    // A repeated offer keeps the tenure it was bound to. Regaining control needs a new offer.
    if (this.active?.id === offer.id) return true;
    const holder = this.options.holder();
    if (holder?.accountId !== offer.accountId || holder.deviceId !== offer.controllerDeviceId) return false;
    this.remove();
    this.active = { ...offer, grantExpiresAt: offer.issuedAt + SAME_HOST_OFFLINE_WRITE_MS,
      controllerGeneration: holder.generation };
    return true;
  }

  /** The live grant this bearer belongs to. Expiry and a changed installation are checked on every use. */
  find(token: string | undefined): HostWriteGrant | undefined {
    const grant = this.active;
    if (!grant || !token || !/^[a-f0-9]{64}$/.test(token) ||
        !timingSafeEqual(sha256(token), Buffer.from(grant.tokenDigest, 'hex'))) return;
    const now = this.now();
    if (grant.issuedAt > now || grant.grantExpiresAt <= now || !this.bound(grant)) {
      this.remove();
      return;
    }
    return grant;
  }

  /** Sign-out on Desktop ends its own grant without the relay. */
  end(token: string | undefined) {
    if (this.find(token)) this.remove();
  }
}
