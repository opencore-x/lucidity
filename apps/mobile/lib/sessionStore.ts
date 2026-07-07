import * as FileSystem from 'expo-file-system/legacy';
import type { AskMessage } from '@/hooks/useLucidAsk';

/**
 * Persists Lucid sessions to a JSON file in the app's document directory so they
 * survive an app restart (SecureStore caps at ~2KB — too small for transcripts).
 *
 * We store the UI transcripts, the Code tab's open repo, AND the Claude Code session
 * id per session — the id is what powers continuity (`--resume`), per the OpenClaw
 * finding: resume the backend's own session, don't replay our message array.
 */

const FILE = FileSystem.documentDirectory + 'lucid-sessions.json';

export interface PersistedSessions {
  sessions: Record<string, AskMessage[]>;
  sessionIds: Record<string, string>; // Lucid session key → Claude Code session id (for --resume)
  activeRepo: string | null; // the Code tab's last-open repo (null = the repo wheel is showing)
  openRepos: string[]; // the Code tab's open-tab strip, in order
}

export async function loadSessions(): Promise<PersistedSessions | null> {
  try {
    const info = await FileSystem.getInfoAsync(FILE);
    if (!info.exists) return null;
    const parsed = JSON.parse(await FileSystem.readAsStringAsync(FILE)) as PersistedSessions;
    if (!parsed || typeof parsed !== 'object' || !parsed.sessions) return null;
    return {
      sessions: parsed.sessions,
      sessionIds: parsed.sessionIds ?? {},
      activeRepo: parsed.activeRepo ?? null,
      openRepos: parsed.openRepos ?? [],
    };
  } catch {
    return null; // corrupt/missing → start fresh, never throw into the UI
  }
}

export async function saveSessions(data: PersistedSessions): Promise<void> {
  try {
    await FileSystem.writeAsStringAsync(FILE, JSON.stringify(data));
  } catch {
    // best-effort; a failed persist must not break the live session
  }
}
