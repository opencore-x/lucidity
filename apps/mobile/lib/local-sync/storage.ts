import { openDatabaseAsync } from 'expo-sqlite';
import * as FileSystem from 'expo-file-system/legacy';
import { StudioSnapshotSchema } from '@lucidity/shared';
import type { DurableStorage } from './card-store';
import { accountWritesBlocked } from '../auth/account-deletion';

const database = () => openDatabaseAsync('lucidity-local-sync.db');
let initialized: ReturnType<typeof database> | undefined;
function open() {
  return (initialized ??= database()
    .then(async (db) => {
      await db.execAsync(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS sync_accounts (
        scope TEXT PRIMARY KEY NOT NULL, record TEXT NOT NULL
      );`);
      return db;
    })
    .catch((error) => {
      initialized = undefined;
      throw error;
    }));
}

/** A single atomic row contains the confirmed snapshot, outbox and local card faces. */
export function cardStorage(scope: string, legacyKey: readonly unknown[]): DurableStorage {
  return {
    async read() {
      const db = await open();
      const row = await db.getFirstAsync<{ record: string }>(
        'SELECT record FROM sync_accounts WHERE scope = ?',
        scope
      );
      if (row) return JSON.parse(row.record);
      // Import only this account/environment's old cached read. Never delete the
      // source before the new store commits, and never interpret I/O failure as empty.
      const path =
        FileSystem.documentDirectory +
        `card-studio-${encodeURIComponent(JSON.stringify(legacyKey))}.json`;
      if (!(await FileSystem.getInfoAsync(path)).exists) return null;
      const legacy = await FileSystem.readAsStringAsync(path);
      let parsed: unknown;
      try {
        parsed = JSON.parse(legacy);
      } catch {
        return null;
      }
      const snapshot = StudioSnapshotSchema.safeParse(parsed);
      if (!snapshot.success) return null; // Only an incompatible read cache, no pending writes.
      const record = { version: 1 as const, confirmed: snapshot.data, operations: [], faces: {} };
      if (accountWritesBlocked(scope)) return null;
      await db.runAsync(
        'INSERT INTO sync_accounts (scope, record) VALUES (?, ?)',
        scope,
        JSON.stringify(record)
      );
      return record;
    },
    async write(record) {
      const db = await open();
      if (accountWritesBlocked(scope)) return;
      await db.runAsync(
        `INSERT INTO sync_accounts (scope, record) VALUES (?, ?)
        ON CONFLICT(scope) DO UPDATE SET record = excluded.record`,
        scope,
        JSON.stringify(record)
      );
    },
  };
}
