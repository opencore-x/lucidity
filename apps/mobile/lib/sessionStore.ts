import type { WorkspaceMode } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import type { CheckoutContext } from './checkoutHistory';
import { nativeChatCache } from './nativeChatCache';
export { flushChatWrites as flushSessionWrites } from './chatCache';

export interface PersistedSessions {
  checkoutContexts?: Record<string, CheckoutContext>;
  sessions: Record<string, AskMessage[]>;
  sessionIds: Record<string, string>; // Lucid session key → Claude Code session id (for --resume)
  activeRepo: string | null; // the Code tab's last-open repo (null = the repo wheel is showing)
  openRepos?: string[]; // the Code tab's open-tab strip, in order
  closedDesktopRepos?: Record<string, string[]>; // Mobile Close wins on that computer until explicitly reopened.
  /** Repo id → where its turns run (#121). Sticky: you pick once per repo. Absent → worktree.
   *  Lives on the phone; the daemon holds no per-repo mode, only its `allowInPlace` veto. */
  modes: Record<string, WorkspaceMode>;
  /** Repo id → the branch its last turn ran on. Lets the next turn notice the Mac moved to
   *  another branch underneath an in-place session. */
  turnBranches: Record<string, string>;
}

function cache(accountId: string) {
  return nativeChatCache(accountId, 'lucid-sessions', (value): PersistedSessions | null => {
    const parsed = value as PersistedSessions;
    if (!parsed || typeof parsed !== 'object' || !parsed.sessions) return null;
  return {
    sessions: parsed.sessions,
    sessionIds: parsed.sessionIds ?? {},
    activeRepo: parsed.activeRepo ?? null,
    openRepos: parsed.openRepos,
    closedDesktopRepos: parsed.closedDesktopRepos,
    modes: parsed.modes ?? {},
    turnBranches: parsed.turnBranches ?? {},
    checkoutContexts: parsed.checkoutContexts ?? {},
  };
  });
}
export const loadSessions = (accountId: string) => cache(accountId).load();
export const saveSessions = (data: PersistedSessions, accountId: string) => cache(accountId).save(data);
