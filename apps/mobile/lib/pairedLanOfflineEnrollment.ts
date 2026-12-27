import { z } from 'zod';
import { LanEnrollment, LanOffer, PAIRED_LAN_CLOCK_SKEW_MS, PAIRED_LAN_LEASE_MS } from '@lucidity/shared/paired-lan-enrollment';

const clock = z.object({ boot: z.string().min(1).max(64), elapsed: z.number().nonnegative().finite() });
const stamp = clock.extend({ wall: z.number().int().positive(), leaseId: z.uuid() });
const stored = z.object({
  version: z.literal(1),
  active: z.object({ handle: z.string().min(1).max(128), enrollment: LanEnrollment,
    asked: LanOffer.shape.read.optional() }).optional(),
  revoked: z.array(z.string()),
  mobileClock: stamp.optional().catch(undefined),
});

export type LanLeaseClock = z.infer<typeof clock>;
export type OfflineSelection = NonNullable<z.infer<typeof stored>['active']> & { current(): boolean };

/** A clock stamp is created only for a freshly installed, online enrollment. */
export function stampLanEnrollment(leaseId: string, clock: LanLeaseClock | null | undefined, wall: number) {
  const valid = stamp.safeParse({ ...clock, leaseId, wall });
  return valid.success ? valid.data : undefined;
}

export function parseStoredLanEnrollment(value: string | null) {
  if (!value) return;
  try {
    const parsed = stored.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return;
  }
}

export function offlineLanSelection(value: string | null, clock: () => LanLeaseClock | null | undefined,
  now = Date.now, expire?: (accountId: string, handle: string) => void): OfflineSelection | undefined {
  const stored = parseStoredLanEnrollment(value);
  if (!stored?.active || !stored.mobileClock) return;
  const saved = stored.active;
  const checkpoint = stored.mobileClock;
  const { pair, lease } = saved.enrollment;
  if (checkpoint.leaseId !== lease.id || stored.revoked.includes(pair.generation + ':' + pair.deviceRecord) ||
      checkpoint.wall < lease.issuedAt - PAIRED_LAN_CLOCK_SKEW_MS || checkpoint.wall >= lease.expiresAt ||
      lease.expiresAt - lease.issuedAt > PAIRED_LAN_LEASE_MS) return;
  let expired = false;
  const current = () => {
    if (expired) return false;
    const time = now();
    const sample = clock();
    const sameBoot = sample?.boot === checkpoint.boot;
    const passed = time >= lease.expiresAt || (sameBoot &&
      sample.elapsed - checkpoint.elapsed >= lease.expiresAt - checkpoint.wall);
    if (passed) expire?.(pair.peer.accountId, saved.handle);
    expired = passed || !sameBoot || sample.elapsed < checkpoint.elapsed || time < checkpoint.wall;
    return !expired;
  };
  return current() ? { ...saved, current } : undefined;
}
