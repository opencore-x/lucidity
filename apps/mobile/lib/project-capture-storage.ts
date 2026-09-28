import { openDatabaseAsync } from 'expo-sqlite';
import type { ProjectCaptureStorage } from './project-capture';
import { accountWritesBlocked } from './auth/account-deletion';

let opening: ReturnType<typeof openDatabaseAsync> | undefined;
function database() {
  return (opening ??= openDatabaseAsync('project-requests.db')
    .then(async (db) => {
      await db.execAsync(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS requests (scope TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL);`);
      return db;
    })
    .catch((error) => {
      opening = undefined;
      throw error;
    }));
}

export function projectCaptureStorage(scope: string): ProjectCaptureStorage {
  return {
    async load() {
      const db = await database();
      const row = await db.getFirstAsync<{ payload: string }>(
        'SELECT payload FROM requests WHERE scope = ?',
        scope
      );
      if (!row) return [];
      const requests = JSON.parse(row.payload);
      if (!Array.isArray(requests)) throw new Error('Invalid project requests.');
      return requests;
    },
    async save(requests) {
      const db = await database();
      if (accountWritesBlocked(scope)) return;
      await db.runAsync(
        `INSERT INTO requests (scope, payload) VALUES (?, ?)
        ON CONFLICT(scope) DO UPDATE SET payload = excluded.payload`,
        scope,
        JSON.stringify(requests)
      );
    },
  };
}
