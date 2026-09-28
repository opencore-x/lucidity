import { openDatabaseAsync } from 'expo-sqlite';
import { PlanDraftSchema, type PlanDraft } from './day-plan-draft';
import { accountWritesBlocked } from './auth/account-deletion';

let opening: ReturnType<typeof openDatabaseAsync> | undefined;
function database() {
  return (opening ??= openDatabaseAsync('day-plans.db').then(async (db) => {
    await db.execAsync(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS drafts (scope TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL);`);
    return db;
  }).catch((error) => { opening = undefined; throw error; }));
}

/** Environment + account + date scope, so another sign-in never opens this draft. */
export function dayPlanStorage(scope: string) {
  let writing = Promise.resolve();
  return {
    async load(): Promise<PlanDraft | null> {
      const db = await database();
      const row = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM drafts WHERE scope = ?', scope);
      return row ? PlanDraftSchema.parse(JSON.parse(row.payload)) : null;
    },
    write(draft: PlanDraft | null) {
      writing = writing.catch(() => {}).then(async () => {
        const db = await database();
        if (accountWritesBlocked(scope)) return;
        if (!draft) await db.runAsync('DELETE FROM drafts WHERE scope = ?', scope);
        else await db.runAsync(`INSERT INTO drafts(scope, payload) VALUES (?, ?)
          ON CONFLICT(scope) DO UPDATE SET payload = excluded.payload`, scope, JSON.stringify(draft));
      });
      return writing;
    },
  };
}
