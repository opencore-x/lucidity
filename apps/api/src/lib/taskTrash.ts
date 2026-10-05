import { sql } from '@lucidity/db';
import { uuidv7 } from 'uuidv7';
import { db } from './db.js';
import { withTaskActor, type TaskActor } from './taskActivity.js';
import { assertTaskTreeWrite } from './taskTree.js';
import { forbiddenError } from './errors.js';

export async function trashTask(id: string, actor: TaskActor, batchId = uuidv7()): Promise<string[]> {
  if (!actor.userId) throw forbiddenError();
  await assertTaskTreeWrite(id, actor.userId);
  const result = await withTaskActor(actor, (database) => database.execute(sql`
    SELECT trash_task(${id}::uuid, ${actor.userId}::uuid, ${batchId}::uuid) AS ids
  `));
  return result.rows[0]?.ids as string[] ?? [];
}

export async function restoreTask(id: string, actor: TaskActor): Promise<string[]> {
  const result = await withTaskActor(actor, (database) => database.execute(sql`
    SELECT restore_task(${id}::uuid) AS ids
  `));
  return result.rows[0]?.ids as string[] ?? [];
}

export async function purgeExpiredTasks(): Promise<number> {
  // Expire download audiences even when the bounded physical purge has a backlog.
  await db.execute(sql`SELECT task_sync_expire_trash()`);
  const result = await db.execute(sql`SELECT purge_expired_tasks(100) AS count`);
  return Number(result.rows[0]?.count ?? 0);
}

/** Bounded sweeps; SKIP LOCKED allows several API replicas without duplicate work. */
export function startTaskRetentionWorker(): () => void {
  let running = false;
  let stopped = false;
  const sweep = async () => {
    if (running || stopped) return;
    running = true;
    try {
      // Up to 1,000 tasks per sweep, including deep trees processed from leaves.
      for (let batch = 0; batch < 10 && !stopped; batch++) {
        if (await purgeExpiredTasks() === 0) break;
      }
    } catch (error) {
      console.error('Task retention sweep failed', error);
    } finally { running = false; }
  };
  const timer = setInterval(() => void sweep(), 60 * 60 * 1000);
  timer.unref();
  void sweep();
  return () => { stopped = true; clearInterval(timer); };
}
