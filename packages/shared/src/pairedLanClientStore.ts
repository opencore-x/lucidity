import { z } from 'zod';
import { LanEnrollment, PAIRED_LAN_LEASE_MS, sameLanRead } from './pairedLanEnrollment.js';
import { samePairedLanScope } from './pairedLanReads.js';
import type { LanClientSelection, PairedLanProtectedClient } from './pairedLanClientEnrollment.js';

const stored = z.strictObject({
  version: z.literal(1),
  active: z.strictObject({ handle: z.string().min(1).max(128), enrollment: LanEnrollment }).optional(),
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
  const binding = (enrollment: LanEnrollment) => enrollment.pair.generation + ':' + enrollment.pair.deviceRecord;
  const selected = (revision: string, enrollment: LanEnrollment) => {
    const current = options.current();
    const { pair, lease } = enrollment;
    return current?.revision === revision && current.generation === pair.generation &&
      current.daemonRelease === pair.daemonRelease && current.release === pair.clientRelease &&
      samePairedLanScope(current.scope, pair.peer) && sameLanRead(current.read, lease.read) &&
      lease.issuedAt <= now() && lease.expiresAt > now() && lease.expiresAt - lease.issuedAt <= PAIRED_LAN_LEASE_MS;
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
      if (!active || saved.revoked.includes(binding(active.enrollment)) || !selected(revision, active.enrollment)) return;
      if (await options.native.matchesIdentity(active.handle, active.enrollment) && selected(revision, active.enrollment)) return active;
    }),
    install: (revision, handle, enrollment, signal) => serialize(async () => {
      const saved = await load();
      const valid = () => !signal.aborted && selected(revision, enrollment) && !saved.revoked.includes(binding(enrollment));
      if (!valid() || (saved.active && binding(saved.active.enrollment) === binding(enrollment) &&
          saved.active.enrollment.lease.issuedAt >= enrollment.lease.issuedAt)) return false;
      if (!await options.native.installIdentity(revision, handle, enrollment) || !valid()) return false;
      await persist({ ...saved, active: { handle, enrollment } });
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
    retire: (revision, handle, reason) => serialize(async () => {
      const saved = await load();
      if (saved.active?.handle !== handle) return;
      const revoked = reason === 'revoked'
        ? [...new Set([...saved.revoked, binding(saved.active.enrollment)])]
        : saved.revoked;
      await persist({ version: 1, revoked });
      await options.native.discard(revision, handle);
    }),
  };
}
