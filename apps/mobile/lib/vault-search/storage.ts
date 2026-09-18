import * as FileSystem from 'expo-file-system/legacy';
import { LocalSearchIndex } from '@lucidity/shared';

let opened: Promise<LocalSearchIndex> | undefined;

/** Caches are device-local, excluded from backup and unrelated to Card sync. */
export function localSearchIndex(): Promise<LocalSearchIndex> {
  return (opened ??= (async () => {
    if (!FileSystem.cacheDirectory) throw new Error('Local search storage is unavailable.');
    // Older installed clients must still open Notes even if SQLite is absent.
    const { openDatabaseAsync } = await import('expo-sqlite');
    const directory = FileSystem.cacheDirectory + 'lucidity-vault-search/';
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    const db = await openDatabaseAsync('search-v1.db', {}, directory);
    return new LocalSearchIndex({
      exec: (sql) => db.execAsync(sql),
      run: (sql, params) => db.runAsync(sql, params),
      all: (sql, params) => db.getAllAsync(sql, params),
    });
  })().catch((error) => {
    opened = undefined;
    throw error;
  }));
}
