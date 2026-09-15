import * as FileSystem from 'expo-file-system/legacy';
import type { WorkerLane } from '@/hooks/useFleet';

/**
 * Persists the Squad board's worker lanes so the board, and every worker's chat, survive an app
 * restart the way the Solo transcripts already do (#302). Before this the fleet was plain React
 * state, so a relaunch dropped every lane while the daemon carried on running the workers, their
 * branches and their PRs.
 *
 * Its own file rather than a field on `PersistedSessions`: `saveSessions` rewrites that whole
 * object on every change, and the fleet lives in a different provider, so sharing one file would
 * be two independent writers clobbering each other.
 */

const FILE = FileSystem.documentDirectory + 'lucid-fleet.json';
const TMP = FILE + '.tmp';

export interface PersistedFleet {
  /** Every repo's lanes, keyed by workerId. Each lane carries its own `repoId` and the board
   *  filters on it, so this stays one flat map exactly like the live state. */
  workers: Record<string, WorkerLane>;
}

async function readIfValid(path: string): Promise<PersistedFleet | null> {
  const info = await FileSystem.getInfoAsync(path);
  if (!info.exists) return null;
  const parsed = JSON.parse(await FileSystem.readAsStringAsync(path)) as PersistedFleet;
  if (!parsed || typeof parsed !== 'object' || !parsed.workers) return null;
  return { workers: parsed.workers };
}

export async function loadFleet(): Promise<PersistedFleet | null> {
  // Same torn-read fallback as `sessionStore`: `moveAsync` removes the destination before moving
  // the replacement in, so a crash inside that window leaves the good copy only in TMP.
  for (const path of [FILE, TMP]) {
    try {
      const parsed = await readIfValid(path);
      if (parsed) return parsed;
    } catch {
      // corrupt at this path — try the next one
    }
  }
  return null; // genuinely missing/unreadable → start with an empty board, never throw into the UI
}

let saving = Promise.resolve();
export function saveFleet(data: PersistedFleet): Promise<void> {
  const snapshot = JSON.stringify(data);
  saving = saving.then(async () => {
    try {
      // Write-then-rename, for the reason recorded in `sessionStore`: writing straight onto FILE
      // meant a kill mid-write truncated it, and the next read took truncated JSON for "nothing here".
      await FileSystem.writeAsStringAsync(TMP, snapshot);
      await FileSystem.moveAsync({ from: TMP, to: FILE });
    } catch {
      // best-effort; a failed persist must not break the live board
    }
  });
  return saving;
}
