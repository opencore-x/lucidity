import { useEffect } from 'react';
import type { PairedLanConversation } from './pairedLanEnrollmentOwner';

let viewed: PairedLanConversation | undefined;
const listeners = new Set<() => void>();

/** The conversation last opened in Code. Paired LAN reads are asked for it. */
export const viewedLanConversation = {
  get: () => viewed,
  set(next: PairedLanConversation | undefined) {
    if (next?.repoId === viewed?.repoId && next?.revision === viewed?.revision && next?.workerId === viewed?.workerId) return;
    viewed = next;
    listeners.forEach(listener => listener());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};

export function useViewedLanConversation(target?: { repoId: string; revision?: string; workerId?: string }) {
  const { repoId, revision, workerId } = target ?? {};
  useEffect(() => {
    if (repoId && revision) viewedLanConversation.set({ repoId, revision, ...(workerId ? { workerId } : {}) });
  }, [repoId, revision, workerId]);
}
