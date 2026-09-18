import * as FileSystem from 'expo-file-system/legacy';
import type { JournalQueueStore, PendingSegment } from './journalQueue';

/**
 * Disk backing for the {@link JournalQueue} — captures that haven't reached the server
 * yet, held in the document directory so they survive being killed in the background.
 *
 * Same write-then-rename dance as {@link ./flightRecorderStore} and {@link ./sessionStore}:
 * a crash midway through a write leaves the previous file intact rather than truncating
 * the outbox into "you said nothing today". For a journal that's the difference between
 * losing one capture and losing the drive.
 */

const FILE = FileSystem.documentDirectory + 'lucid-journal-queue.json';
const TMP = FILE + '.tmp';

async function readIfValid(path: string): Promise<PendingSegment[] | null> {
  const info = await FileSystem.getInfoAsync(path);
  if (!info.exists) return null;
  const parsed = JSON.parse(await FileSystem.readAsStringAsync(path)) as unknown;
  if (!Array.isArray(parsed)) throw new Error('Invalid Journal recovery file.');
  if (
    !parsed.every(
      (s): s is PendingSegment =>
        !!s &&
        typeof s === 'object' &&
        typeof (s as PendingSegment).id === 'string' &&
        typeof (s as PendingSegment).transcript === 'string' &&
        typeof (s as PendingSegment).localDate === 'string'
    )
  )
    throw new Error('A Journal recovery entry needs attention.');
  return parsed;
}

export const fileJournalQueueStore: JournalQueueStore = {
  async load() {
    let failure: unknown;
    for (const path of [FILE, TMP]) {
      try {
        const parsed = await readIfValid(path);
        if (parsed) return parsed;
      } catch (error) {
        failure = error;
      }
    }
    if (failure)
      throw new Error(
        'Unsent Journal captures could not be read. The recovery files have been preserved.'
      );
    return null;
  },

  async save(pending) {
    await FileSystem.writeAsStringAsync(TMP, JSON.stringify(pending));
    await FileSystem.moveAsync({ from: TMP, to: FILE });
  },
};
