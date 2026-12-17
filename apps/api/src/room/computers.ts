import type { Computer } from '@lucidity/shared';
import type { HostPrincipal } from '../lib/computerHostAuth.js';

export interface ComputerStore {
  get(userId: string): Promise<Computer | null>;
  observe(userId: string, id: string, name: string, auth?: HostPrincipal): Promise<Computer>;
}

/** Lazy imports keep socket tests independent of database credentials. */
export const computerStore: ComputerStore = {
  async get(userId) {
    const { db } = await import('../lib/db.js');
    const { computers } = await import('@lucidity/db');
    const { eq } = await import('@lucidity/db');
    const [row] = await db
      .select()
      .from(computers)
      .where(eq(computers.userId, userId));
    return row && (!row.setupManaged || row.keyHash)
      ? {
          id: row.id,
          name: row.name,
          pairedAt: row.pairedAt.toISOString(),
          lastSeenAt: row.lastSeenAt.toISOString(),
        }
      : null;
  },
  async observe(userId, id, name, auth) {
    const { db, withDatabaseTransaction } = await import('../lib/db.js');
    const { assertComputerHost, lockComputerAccount } = await import('../lib/computerHostAuth.js');
    const { computers } = await import('@lucidity/db');
    const { sql } = await import('@lucidity/db');
    const now = new Date();
    return withDatabaseTransaction(async () => {
      await lockComputerAccount(userId);
      if (auth) await assertComputerHost(userId, id, auth);
      const [row] = await db
        .insert(computers)
        .values({ userId, id, name, keyHash: auth?.hash, pairedAt: now, lastSeenAt: now })
        .onConflictDoUpdate({
          target: computers.userId,
          set: {
            id, name, keyHash: auth?.hash, lastSeenAt: now,
            pairedAt: sql`CASE WHEN ${computers.id} = ${id} AND
              (${computers.keyHash} IS NULL OR ${auth?.hash ?? null}::text IS NULL OR ${computers.keyHash} = ${auth?.hash ?? null})
              THEN ${computers.pairedAt}
              ELSE GREATEST(${computers.pairedAt} + interval '1 millisecond', ${now.toISOString()}::timestamptz) END`,
          },
        })
        .returning();
      return {
        id: row!.id,
        name: row!.name,
        pairedAt: row!.pairedAt.toISOString(),
        lastSeenAt: row!.lastSeenAt.toISOString(),
      };
    });
  },
};
