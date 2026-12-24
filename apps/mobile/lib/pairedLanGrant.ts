import type { CodeReadScope } from '@lucidity/shared';
import type { LanEnrollment } from '@lucidity/shared/paired-lan-enrollment';
import type { PairedLanConversation } from './pairedLanEnrollmentOwner';

export type LanGrant = { scope: CodeReadScope; read: LanEnrollment['lease']['read']; expiresAt: number };

let current: LanGrant | undefined;

/** What the applied lease lets this phone ask the computer for. The enrollment owner sets it. */
export const appliedLanGrant = {
  get: () => current,
  set(next?: LanGrant) { current = next; },
  /** A conversation now seen at another revision is no longer the one the lease names. */
  viewing(conversation?: PairedLanConversation) {
    const history = current?.read.history;
    if (current && history && conversation && history.repoId === conversation.repoId &&
        history.workerId === conversation.workerId && history.revision !== conversation.revision)
      current = { ...current, read: { settings: current.read.settings } };
  },
};
