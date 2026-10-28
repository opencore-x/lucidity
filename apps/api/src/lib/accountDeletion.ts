import { createHash } from 'node:crypto';
import { accountDeletions, eq, or, sql } from '@lucidity/db';
import { db } from './db.js';
import {
  deleteClerkIdentity,
  type CleanupCheckpoint,
  type IdentityCleanup,
} from './deleteClerkIdentity.js';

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

type DeleteIdentity = (
  id: string,
  legacy: boolean,
  checkpoint: CleanupCheckpoint,
) => Promise<void>;

export async function processAccountDeletions(
  deleteIdentity: DeleteIdentity = deleteClerkIdentity,
) {
  const claimed = (await db.execute(sql`
    UPDATE account_deletions SET attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes'
    WHERE user_id IN (SELECT user_id FROM account_deletions
      WHERE completed_at IS NULL AND next_attempt_at <= now()
      ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED)
    RETURNING user_id, clerk_id, legacy_clerk_id, attempts, provider_cleanup
  `)) as {
    rows: {
      user_id: string;
      clerk_id: string | null;
      legacy_clerk_id: string | null;
      attempts: number;
      provider_cleanup: Record<string, IdentityCleanup>;
    }[];
  };
  for (const job of claimed.rows) {
    try {
      for (const [identity, legacy] of [
        [job.legacy_clerk_id, true],
        [job.clerk_id, false],
      ] as const) {
        if (!identity) continue;
        const slot = legacy ? 'legacy' : 'current';
        await deleteIdentity(identity, legacy, {
          state: job.provider_cleanup[slot],
          save: async (state) => {
            job.provider_cleanup[slot] = state;
            await db
              .update(accountDeletions)
              .set({ providerCleanup: job.provider_cleanup })
              .where(eq(accountDeletions.userId, job.user_id));
          },
        });
      }
      await db
        .update(accountDeletions)
        .set({
          completedAt: new Date(),
          clerkId: null,
          legacyClerkId: null,
          providerCleanup: {},
        })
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
