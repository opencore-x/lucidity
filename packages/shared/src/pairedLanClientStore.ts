import { z } from 'zod';
import {
  grantsLanRead, LanEnrollment, LanOffer, PAIRED_LAN_CLOCK_SKEW_MS, PAIRED_LAN_LEASE_MS, pairedLanLeaseLive, sameLanRead, sameLanWrite,
  type LanPair,
} from './pairedLanEnrollment.js';
import { samePairedLanScope } from './pairedLanReads.js';
import type { LanClientSelection, PairedLanProtectedClient } from './pairedLanClientEnrollment.js';

const stored = z.strictObject({
  version: z.literal(1),
  active: z.strictObject({ handle: z.string().min(1).max(128), enrollment: LanEnrollment,
    /** What was asked for. The lease may hold less, and then it answers only this request. */
    asked: LanOffer.shape.read.optional(), askedWrite: LanOffer.shape.write }).optional(),
  revoked: z.array(z.string().max(120)).max(4096),
});
type NativeIdentity = Pick<PairedLanProtectedClient, 'prepare' | 'sign' | 'discard'> & {
  /** Verify and attach the public certificate chain to the existing protected key. */
  installIdentity(revision: string, handle: string, enrollment: LanEnrollment): Promise<boolean>;
  /** Confirm the installed native identity still uses the issued client certificate. */
  matchesIdentity(handle: string, enrollment: LanEnrollment): Promise<boolean>;
};

/** One instance per installation. The storage implementation must replace one
 * protected record atomically. The native owner gates selection on the same scope. */
export function pairedLanClientStore(options: {
  current(): LanClientSelection | undefined;
  storage: { read(): Promise<string | null>; write(value: string): Promise<void> };
  native: NativeIdentity;
  now?: () => number;
}): PairedLanProtectedClient {
  let queue: Promise<unknown> = Promise.resolve();
  let failed = false;
  const withdrawing = new Set<string>();
  const now = options.now ?? Date.now;
  function serialize<T>(work: () => Promise<T>) {
    const next = queue.then(async () => {
      if (failed) throw Error('Paired LAN credentials are unavailable.');
      return work();
    });
    queue = next.catch(() => undefined);
    return next;
  }
  const load = async (): Promise<z.infer<typeof stored>> => {
    try {
      const value = await options.storage.read();
      return value === null ? { version: 1, revoked: [] } : stored.parse(JSON.parse(value));
    } catch (error) { failed = true; throw error; }
  };
  const persist = async (value: z.infer<typeof stored>) => {
    try { await options.storage.write(JSON.stringify(stored.parse(value))); }
    catch (error) { failed = true; throw error; }
  };
  const binding = (pair: LanPair) => pair.generation + ':' + pair.deviceRecord;
  const selected = (revision: string, enrollment: LanEnrollment, asked: LanClientSelection['read'] = enrollment.lease.read) => {
    const current = options.current();
    const { pair, lease } = enrollment;
    return current?.revision === revision && current.generation === pair.generation &&
      current.daemonRelease === pair.daemonRelease && current.release === pair.clientRelease &&
      samePairedLanScope(current.scope, pair.peer) && sameLanRead(current.read, asked) &&
      grantsLanRead(asked, lease.read, current.conversations) &&
      lease.issuedAt <= now() + PAIRED_LAN_CLOCK_SKEW_MS && lease.expiresAt - lease.issuedAt <= PAIRED_LAN_LEASE_MS &&
      pairedLanLeaseLive(lease, now());
  };
  return {
    prepare: revision => serialize(async () => {
      if (options.current()?.revision !== revision) throw Error('Paired LAN selection expired.');
      return options.native.prepare(revision);
    }),
    sign: (revision, handle, message) => serialize(async () => {
      if (options.current()?.revision !== revision) throw Error('Paired LAN selection expired.');
      return options.native.sign(revision, handle, message);
    }),
    discard: (revision, handle) => options.native.discard(revision, handle),
    load: revision => serialize(async () => {
      const saved = await load();
      const active = saved.active;
      if (!active || saved.revoked.includes(binding(active.enrollment.pair))) return;
      // A lease for every conversation can be reused as the selected chat changes.
      const asked = () => active.enrollment.lease.read.conversations ? options.current()?.read : active.asked;
      if (!selected(revision, active.enrollment, asked())) return;
      if (!withdrawing.has(active.handle) && await options.native.matchesIdentity(active.handle, active.enrollment) &&
          !withdrawing.has(active.handle) && selected(revision, active.enrollment, asked())) return active;
    }),
    install: (revision, handle, enrollment, signal) => serialize(async () => {
      const saved = await load();
      const asked = options.current()?.read;
      const askedWrite = options.current()?.write;
      const valid = () => !signal.aborted && selected(revision, enrollment, asked) && !withdrawing.has(handle) &&
        (!enrollment.lease.write || sameLanWrite(enrollment.lease.write, askedWrite)) && !saved.revoked.includes(binding(enrollment.pair));
      if (!valid() || (saved.active && binding(saved.active.enrollment.pair) === binding(enrollment.pair) &&
          saved.active.enrollment.lease.issuedAt >= enrollment.lease.issuedAt)) return false;
      if (!await options.native.installIdentity(revision, handle, enrollment) || !valid()) return false;
      await persist({ ...saved, active: { handle, enrollment, asked, askedWrite } });
      if (!valid()) {
        await persist(saved);
        return false;
      }
      if (saved.active && saved.active.handle !== handle) {
        // The old identity is no longer selected and its daemon grant was replaced.
        await options.native.discard(revision, saved.active.handle).catch(() => undefined);
      }
      return true;
    }),
    withdraw: (revision, handle) => {
      withdrawing.add(handle);
      return serialize(async () => {
        const saved = await load();
        if (saved.active?.handle !== handle) return;
        await persist({ ...saved, active: undefined });
        await options.native.discard(revision, handle);
      }).finally(() => withdrawing.delete(handle));
    },
    revoke: (revision, pair) => serialize(async () => {
      const saved = await load();
      const key = binding(pair);
      const active = saved.active;
      const retire = active && binding(active.enrollment.pair) === key;
      if (!retire && saved.revoked.includes(key)) return;
      await persist({ ...saved, active: retire ? undefined : active, revoked: [...new Set([...saved.revoked, key])] });
      if (retire) await options.native.discard(options.current()?.revision ?? revision, active.handle);
    }),
  };
}
