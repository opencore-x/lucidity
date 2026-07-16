import * as FileSystem from 'expo-file-system/legacy';
import type { FlightRecorderStore, TurnRecord } from './flightRecorder';

/**
 * Disk backing for the {@link FlightRecorder} — the phone half of an incident bundle, persisted
 * so it survives a relaunch (the moment the failures that matter — background freeze, relaunch
 * recovery, session reset — actually happen). Kept in the document directory as a small JSON
 * array, written with the same write-then-rename dance as {@link ./sessionStore} so a crash
 * mid-write can't truncate the ledger into "no history".
 */

const FILE = FileSystem.documentDirectory + 'lucid-flight-recorder.json';
const TMP = FILE + '.tmp';

async function readIfValid(path: string): Promise<TurnRecord[] | null> {
  const info = await FileSystem.getInfoAsync(path);
  if (!info.exists) return null;
  const parsed = JSON.parse(await FileSystem.readAsStringAsync(path)) as unknown;
  if (!Array.isArray(parsed)) return null;
  return parsed.filter(
    (r): r is TurnRecord =>
      !!r &&
      typeof r === 'object' &&
      typeof (r as TurnRecord).requestId === 'string' &&
      Array.isArray((r as TurnRecord).transitions)
  );
}

export const fileFlightRecorderStore: FlightRecorderStore = {
  async load() {
    for (const path of [FILE, TMP]) {
      try {
        const parsed = await readIfValid(path);
        if (parsed) return parsed;
      } catch {
        // corrupt at this path — fall through to the temp copy, then to a fresh ledger
      }
    }
    return null;
  },

  async save(records) {
    try {
      await FileSystem.writeAsStringAsync(TMP, JSON.stringify(records));
      await FileSystem.moveAsync({ from: TMP, to: FILE });
    } catch {
      // best-effort; a failed persist must not break the live session
    }
  },
};
