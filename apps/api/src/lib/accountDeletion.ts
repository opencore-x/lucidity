import { createHash } from 'node:crypto';
import { accountDeletions, eq, or, sql } from '@lucidity/db';
import { db } from './db.js';

export const identityHash = (id: string) =>
  createHash('sha256').update(id).digest('hex');

export async function deletionForIdentity(id: string) {
  const hash = identityHash(id);
  const [receipt] = await db
    .select()
    .from(accountDeletions)
    .where(
      or(
        eq(accountDeletions.identityHash, hash),
        eq(accountDeletions.legacyIdentityHash, hash),
      ),
    );
  return receipt;
}

type DeleteIdentity = (id: string, legacy: boolean) => Promise<void>;

async function deleteClerkIdentity(id: string, legacy: boolean) {
  const key = legacy
    ? process.env.CLERK_LEGACY_SECRET_KEY
    : process.env.CLERK_SECRET_KEY;
  if (!key) throw new Error('Clerk deletion credentials unavailable');
  const response = await fetch(
    `https://api.clerk.com/v1/users/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    },
  );
  // A retry after a lost response must finish, including across the legacy cutover.
  if (!response.ok && response.status !== 404)
    throw new Error('Clerk deletion failed');
}

export async function processAccountDeletions(
  deleteIdentity: DeleteIdentity = deleteClerkIdentity,
) {
  const claimed = (await db.execute(sql`
    UPDATE account_deletions SET attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes'
    WHERE user_id IN (SELECT user_id FROM account_deletions
      WHERE completed_at IS NULL AND next_attempt_at <= now()
      ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED)
    RETURNING user_id, clerk_id, legacy_clerk_id, attempts
  `)) as {
    rows: {
      user_id: string;
      clerk_id: string | null;
      legacy_clerk_id: string | null;
      attempts: number;
    }[];
  };
  for (const job of claimed.rows) {
    try {
      if (job.legacy_clerk_id) await deleteIdentity(job.legacy_clerk_id, true);
      if (job.clerk_id) await deleteIdentity(job.clerk_id, false);
      await db
        .update(accountDeletions)
        .set({ completedAt: new Date(), clerkId: null, legacyClerkId: null })
        .where(eq(accountDeletions.userId, job.user_id));
    } catch {
      const seconds = Math.min(3600, 30 * 2 ** Math.min(job.attempts, 7));
      await db
        .update(accountDeletions)
        .set({ nextAttemptAt: new Date(Date.now() + seconds * 1000) })
        .where(eq(accountDeletions.userId, job.user_id));
      console.error(
        '[account-deletion] Identity cleanup will retry',
        job.user_id,
      );
    }
  }
}

export function startAccountDeletionWorker() {
  let running: Promise<void> | undefined;
  const tick = () => {
    if (running) return;
    running = processAccountDeletions()
      .catch(() =>
        console.error('[account-deletion] Could not process deletion queue'),
      )
      .finally(() => {
        running = undefined;
      });
  };
  tick();
  const timer = setInterval(tick, 30_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
