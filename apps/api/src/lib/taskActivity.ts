import type { Context } from 'hono';
import { sql, type SQL } from '@lucidity/db';
import { z } from 'zod';
import { callerUsedApiKey } from './auth.js';
import { db, inDatabaseTransaction } from './db.js';

export type TaskActor = {
  userId: string | null;
  kind: 'human' | 'agent' | 'system';
  agentProvider?: 'claude' | 'codex' | null;
  agentModel?: string | null;
  agentClient?: string | null;
};

const metadata = z.object({
  agentProvider: z.enum(['claude', 'codex']).optional(),
  agentModel: z.string().trim().min(1).max(100).optional(),
  agentClient: z.string().trim().min(1).max(100).optional(),
});

/** Identity comes from authentication; headers are optional agent display claims only. */
export function taskActor(c: Context, userId: string): TaskActor {
  if (!callerUsedApiKey(c) || c.req.header('X-Lucidity-Actor') !== 'agent') {
    return { userId, kind: 'human' };
  }
  const details = metadata.safeParse({
    agentProvider: c.req.header('X-Lucidity-Agent-Provider'),
    agentModel: c.req.header('X-Lucidity-Agent-Model'),
    agentClient: c.req.header('X-Lucidity-Agent-Client'),
  });
  return { userId, kind: 'agent', ...(details.success ? details.data : {}) };
}

/**
 * The mutation and its actor context share one transaction. PostgreSQL's trigger
 * records the actual old/new values under the row lock, including concurrent edits
 * and SQL functions used by capture. No fire-and-forget audit writes.
 *
 * Neon HTTP supports a transactional batch rather than interactive transactions.
 * Local PostgreSQL uses its ordinary transaction with a transaction-bound builder.
 */
type Mutation<T = unknown> = Promise<T> & { getSQL(): SQL };

export async function withTaskActor<T>(
  actor: TaskActor,
  mutation: (database: typeof db) => Mutation<T>,
): Promise<T> {
  const results = await withTaskActorBatch(actor, (database) => [mutation(database)]);
  return results[0];
}

type MutationResults<T extends readonly Mutation[]> = {
  [K in keyof T]: Awaited<T[K]>;
};

export async function withTaskActorBatch<T extends [Mutation, ...Mutation[]]>(
  actor: TaskActor,
  mutations: (database: typeof db) => T,
): Promise<MutationResults<T>> {
  const context = sql`SELECT set_config('lucidity.task_actor', ${JSON.stringify(actor)}, true)`;
  if (inDatabaseTransaction()) {
    await db.execute(context);
    const results: unknown[] = [];
    for (const mutation of mutations(db)) results.push(await mutation);
    return results as MutationResults<T>;
  }
  if (typeof db.batch === 'function') {
    type BatchItem = Parameters<typeof db.batch>[0][number];
    const results = await db.batch([
      db.execute(context),
      ...mutations(db) as unknown as BatchItem[],
    ]);
    return results.slice(1) as MutationResults<T>;
  }
  return db.transaction(async (transaction) => {
    await transaction.execute(context);
    const results: unknown[] = [];
    for (const mutation of mutations(transaction as unknown as typeof db)) {
      results.push(await mutation);
    }
    return results as MutationResults<T>;
  });
}
