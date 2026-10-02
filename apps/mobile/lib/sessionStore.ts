import * as FileSystem from 'expo-file-system/legacy';
import type { WorkspaceMode } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import type { CheckoutContext } from './checkoutHistory';

/**
 * Persists Lucid sessions to a JSON file in the app's document directory so they
 * survive an app restart (SecureStore caps at ~2KB — too small for transcripts).
 *
 * We store the UI transcripts, the Code tab's open repo, AND the Claude Code session
 * id per session — the id is what powers continuity (`--resume`), per the OpenClaw
 * finding: resume the backend's own session, don't replay our message array.
 */

const FILE = FileSystem.documentDirectory + 'lucid-sessions.json';
const TMP = FILE + '.tmp';

export interface PersistedSessions {
  checkoutContexts?: Record<string, CheckoutContext>;
  sessions: Record<string, AskMessage[]>;
  sessionIds: Record<string, string>; // Lucid session key → Claude Code session id (for --resume)
  activeRepo: string | null; // the Code tab's last-open repo (null = the repo wheel is showing)
  openRepos: string[]; // the Code tab's open-tab strip, in order
  /** Repo id → where its turns run (#121). Sticky: you pick once per repo. Absent → worktree.
   *  Lives on the phone; the daemon holds no per-repo mode, only its `allowInPlace` veto. */
  modes: Record<string, WorkspaceMode>;
  /** Repo id → the branch its last turn ran on. Lets the next turn notice the Mac moved to
   *  another branch underneath an in-place session. */
  turnBranches: Record<string, string>;
}

async function readIfValid(path: string): Promise<PersistedSessions | null> {
  const info = await FileSystem.getInfoAsync(path);
  if (!info.exists) return null;
  const parsed = JSON.parse(await FileSystem.readAsStringAsync(path)) as PersistedSessions;
  if (!parsed || typeof parsed !== 'object' || !parsed.sessions) return null;
  return {
    sessions: parsed.sessions,
    sessionIds: parsed.sessionIds ?? {},
    activeRepo: parsed.activeRepo ?? null,
    openRepos: parsed.openRepos ?? [],
    modes: parsed.modes ?? {},
    turnBranches: parsed.turnBranches ?? {},
    checkoutContexts: parsed.checkoutContexts ?? {},
  };
}

export async function loadSessions(): Promise<PersistedSessions | null> {
  // The phone is the ONLY copy of a transcript, so a torn read falls back to the temp file
  // rather than silently starting fresh: `moveAsync` removes the destination before moving
  // the replacement in, so a crash in that window leaves the good data only in TMP.
  for (const path of [FILE, TMP]) {
    try {
      const parsed = await readIfValid(path);
      if (parsed) return parsed;
    } catch {
      // corrupt at this path — try the next one
    }
  }
  return null; // genuinely missing/unreadable → start fresh, never throw into the UI
}

let saving = Promise.resolve();
export const flushSessionWrites = () => saving;
export function saveSessions(data: PersistedSessions): Promise<void> {
  const snapshot = JSON.stringify(data);
  saving = saving.then(async () => {
    try {
      // Write-then-rename. Writing straight onto FILE meant a crash or kill mid-write truncated
      // it, and `loadSessions` read the truncated JSON as "no history" — wiping every transcript.
      await FileSystem.writeAsStringAsync(TMP, snapshot);
      await FileSystem.moveAsync({ from: TMP, to: FILE });
    } catch {
      // best-effort; a failed persist must not break the live session
    }
  });
  return saving;
}
