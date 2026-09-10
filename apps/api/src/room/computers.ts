import type { Computer } from '@lucidity/shared';

export interface ComputerStore {
  get(userId: string): Promise<Computer | null>;
  observe(userId: string, id: string, name: string): Promise<Computer>;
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
    return row
      ? {
          id: row.id,
          name: row.name,
          pairedAt: row.pairedAt.toISOString(),
          lastSeenAt: row.lastSeenAt.toISOString(),
        }
      : null;
  },
  async observe(userId, id, name) {
    const { db } = await import('../lib/db.js');
    const { computers } = await import('@lucidity/db');
    const { sql } = await import('@lucidity/db');
    const now = new Date();
    const [row] = await db
      .insert(computers)
      .values({ userId, id, name, pairedAt: now, lastSeenAt: now })
      .onConflictDoUpdate({
        target: computers.userId,
        set: {
          id,
          name,
          lastSeenAt: now,
          pairedAt: sql`CASE WHEN ${computers.id} = ${id} THEN ${computers.pairedAt} ELSE ${now.toISOString()}::timestamptz END`,
        },
      })
      .returning();
    return {
      id: row!.id,
      name: row!.name,
      pairedAt: row!.pairedAt.toISOString(),
      lastSeenAt: row!.lastSeenAt.toISOString(),
    };
  },
};
