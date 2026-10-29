import { createHash } from 'node:crypto';
import { codingActivities, and, eq, gt, sql } from '@lucidity/db';
import { db, withDatabaseTransaction } from '../lib/db.js';

export const capabilityHash = (token: string) => createHash('sha256').update(token).digest('hex');
export type Subscription = typeof codingActivities.$inferSelect;
export type Enrollment = Omit<Subscription, 'createdAt' | 'pushToken' | 'revision' | 'disabled'>;
export const activityStore = {
  async register(entry: Enrollment): Promise<boolean> {
    return withDatabaseTransaction(async () => {
      // Count in a new statement after acquiring the lock. A single-statement CTE
      // retains its pre-lock snapshot and can miss another enrollment's commit.
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${entry.userId}))`);
      const result = await db.execute(sql`
        WITH capacity AS (SELECT count(*) AS n FROM coding_activities
          WHERE user_id = ${entry.userId}::uuid AND NOT disabled AND expires_at > now())
        INSERT INTO coding_activities (id, user_id, clerk_user_id, session_id, computer_id, app_id, environment, key_hash, expires_at)
        SELECT ${entry.id}::uuid, ${entry.userId}::uuid, ${entry.clerkUserId}, ${entry.sessionId}, ${entry.computerId},
          ${entry.appId}, ${entry.environment}, ${entry.keyHash}, ${entry.expiresAt.toISOString()}::timestamptz
        FROM capacity WHERE n < 8
        ON CONFLICT (id) DO NOTHING RETURNING id`);
      if (result.rows.length) return true;
      const [existing] = await db.select().from(codingActivities).where(and(
        eq(codingActivities.id, entry.id), eq(codingActivities.userId, entry.userId),
        eq(codingActivities.sessionId, entry.sessionId), eq(codingActivities.keyHash, entry.keyHash),
        eq(codingActivities.clerkUserId, entry.clerkUserId), eq(codingActivities.computerId, entry.computerId),
        eq(codingActivities.appId, entry.appId), eq(codingActivities.environment, entry.environment),
        eq(codingActivities.disabled, false), gt(codingActivities.expiresAt, new Date())));
      return Boolean(existing);
    });
  },
  async find(hash: string) {
    const [row] = await db.select().from(codingActivities).where(eq(codingActivities.keyHash, hash));
    return row;
  },
  async token(hash: string, token: string, revision: number) {
    const rows = await db.update(codingActivities).set({ pushToken: token, revision }).where(and(
      eq(codingActivities.keyHash, hash), eq(codingActivities.disabled, false),
      gt(codingActivities.expiresAt, new Date()), sql`${codingActivities.revision} < ${revision}`)).returning();
    return rows[0];
  },
  async revoke(hash: string) {
    await db.update(codingActivities).set({ disabled: true, pushToken: null }).where(eq(codingActivities.keyHash, hash));
  },
  async list(userId: string, computerId: string) {
    return db.select().from(codingActivities).where(and(eq(codingActivities.userId, userId),
      eq(codingActivities.computerId, computerId), eq(codingActivities.disabled, false),
      gt(codingActivities.expiresAt, new Date())));
  },
  async expire(id: string, token: string) {
    // A response to an old token must not disable a newly rotated one.
    await db.update(codingActivities).set({ disabled: true, pushToken: null }).where(and(
      eq(codingActivities.id, id), eq(codingActivities.pushToken, token)));
  },
};
