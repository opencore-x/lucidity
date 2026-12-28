import type { CodeReadScope } from '@lucidity/shared';
import type { LanEnrollment } from '@lucidity/shared/paired-lan-enrollment';
import type { PairedLanConversation } from './pairedLanEnrollmentOwner';

export type LanGrant = {
  id: string;
  scope: CodeReadScope;
  read: LanEnrollment['lease']['read'];
  write?: LanEnrollment['lease']['write'];
  writeTenure?: number;
  expiresAt: number;
  current?(): boolean;
  refused?(): void;
};

/** A read waits this long for a renewal in progress before keeping the answer it has. */
const RENEWAL_WAIT_MS = 10_000;

let current: LanGrant | undefined;
/** Leases ended by anything other than their own replacement. */
let withdrawals = 0;
const appliedAfter = new WeakMap<LanGrant, number>();
let renewal: { done: Promise<void>; finish(): void } | undefined;

function settle() {
  renewal?.finish();
  renewal = undefined;
}

/** What the applied lease lets this phone ask the computer for. The enrollment owner sets it. */
export const appliedLanGrant = {
  get: (): LanGrant | undefined => current,
  set(next: LanGrant) {
    current = { ...next };
    appliedAfter.set(current, withdrawals);
    settle();
  },
  /** A new key is being enrolled, which may replace the current lease. */
  renewing() {
    if (!current || renewal) return;
    let finish!: () => void;
    renewal = { done: new Promise<void>(resolve => { finish = resolve; }), finish };
  },
  /** The applied key is retired because its successor is installed and about to be applied. */
  replaced() {
    current = undefined;
  },
  withdraw() {
    current = undefined;
    withdrawals++;
    settle();
  },
  /** The attempt is over, whether or not it produced a lease. */
  settled: settle,
  /** The lease that replaced `held` without a withdrawal in between, once any renewal ends. */
  async replacement(held: LanGrant, signal: AbortSignal): Promise<LanGrant | undefined> {
    if (renewal) {
      let stop!: () => void;
      const stopped = new Promise<void>(resolve => { stop = resolve; });
      const timer = setTimeout(stop, RENEWAL_WAIT_MS);
      signal.addEventListener('abort', stop, { once: true });
      await Promise.race([renewal.done, stopped]);
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
    return current && current.id !== held.id && appliedAfter.get(current) === appliedAfter.get(held) ? current : undefined;
  },
  /** A conversation now seen at another revision is no longer the one the lease names. */
  viewing(conversation?: PairedLanConversation) {
    const history = current?.read.history;
    if (current && history && conversation && history.repoId === conversation.repoId &&
        history.workerId === conversation.workerId && history.revision !== conversation.revision) {
      const applied = appliedAfter.get(current)!;
      current = { ...current, read: { settings: current.read.settings } };
      appliedAfter.set(current, applied);
    }
  },
};
