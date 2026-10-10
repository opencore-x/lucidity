import type { WorkerLane } from '@/hooks/useWorktrees';
import { nativeChatCache } from './nativeChatCache';

export interface PersistedWorktrees { workers: Record<string, WorkerLane>; selectedWorktrees?: Record<string, string | null>; }
// The cache keeps its old name on disk so saved worktree chats survive the rename.
function cache(accountId: string) {
  return nativeChatCache(accountId, 'lucid-fleet', (value): PersistedWorktrees | null => {
    const parsed = value as PersistedWorktrees;
    return parsed && typeof parsed === 'object' && parsed.workers ? { workers: parsed.workers, selectedWorktrees: parsed.selectedWorktrees } : null;
  });
}
export const loadWorktrees = (accountId: string) => cache(accountId).load();
export const saveWorktrees = (data: PersistedWorktrees, accountId: string) => cache(accountId).save(data);
