import type { WorkerLane } from '@/hooks/useFleet';
import { nativeChatCache } from './nativeChatCache';

export interface PersistedFleet { workers: Record<string, WorkerLane>; selectedWorktrees?: Record<string, string | null>; }
function cache(accountId: string) {
  return nativeChatCache(accountId, 'lucid-fleet', (value): PersistedFleet | null => {
    const parsed = value as PersistedFleet;
    return parsed && typeof parsed === 'object' && parsed.workers ? { workers: parsed.workers, selectedWorktrees: parsed.selectedWorktrees } : null;
  });
}
export const loadFleet = (accountId: string) => cache(accountId).load();
export const saveFleet = (data: PersistedFleet, accountId: string) => cache(accountId).save(data);
